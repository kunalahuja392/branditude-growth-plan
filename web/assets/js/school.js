// Business portal: school edition (business type "School", module "classes"; students, attendance, fees, enquiries, tests come from classes.js)
//   #sclasses Classes & year (sections, roll numbers, promotion)   #sfeeset Fee structure (heads, concessions, late fee, online pay)
//   #sreport Report cards   #shw Homework & notices   #sbus Transport   #scert Certificates & ID cards
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, toast, openModal, closeModal, confirmBox, formModal, prettyPhone, fmtDate, todayISO, ico } from "./ui.js";
import { printHTML } from "./staff.js";
import { qrDataUrl } from "./payqr.js";

let A;
const ctx = () => A.ctx();
const BID = () => ctx().BID;
const biz = () => ctx().D.biz;
const rpc = (fn, args) => q(sb.rpc(fn, args));
const owner = () => A.can("settings");
const feesOk = () => A.can("c_fees");
const spin = `<div class="loading"><span class="spinner"></span></div>`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DEF_CLASSES = ["Nursery", "LKG", "UKG", ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)];
const wa = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
const link = (s) => new URL(`p.html?t=${s.token}`, location.href).href;
const first = (n) => String(n || "").trim().split(" ")[0];
const err = (e) => toast(e.message || String(e), "error");
async function guard(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { err(e); } finally { if (btn) btn.disabled = false; } }

const S = { y: null, years: [], set: null, secs: [], allSecs: [], students: [], enrol: [], route: null };
async function load() {
  const [years, set, secs, students, enrol] = await Promise.all([
    q(sb.from("sc_years").select("*").eq("business_id", BID()).order("starts", { ascending: false })),
    q(sb.from("cl_settings").select("*").eq("business_id", BID()).maybeSingle()).catch(() => null),
    q(sb.from("cl_batches").select("*").eq("business_id", BID()).neq("class_name", "").order("name")),
    q(sb.from("cl_students").select("*").eq("business_id", BID()).order("name").limit(10000)),
    q(sb.from("cl_enrolments").select("*").eq("business_id", BID()).eq("active", true).limit(20000)),
  ]);
  const y = years.find((x) => x.current) || null;
  const cls = set?.classes || DEF_CLASSES, ord = (c) => { const i = cls.indexOf(c); return i < 0 ? 999 : i; };
  Object.assign(S, { years, y, set, allSecs: secs, students, enrol,
    secs: secs.filter((b) => y && b.year_id === y.id).sort((a, b) => ord(a.class_name) - ord(b.class_name) || a.section.localeCompare(b.section)) });
}
const stu = (id) => S.students.find((s) => s.id === id);
const secOf = (sid) => { const e = S.enrol.filter((x) => x.student_id === sid).map((x) => S.secs.find((b) => b.id === x.batch_id)).filter(Boolean); return e[0] || null; };
const inSec = (bid) => S.enrol.filter((e) => e.batch_id === bid).map((e) => ({ ...stu(e.student_id), roll_no: e.roll_no, eid: e.id })).filter((s) => s.id && s.status === "active")
  .sort((a, b) => (a.roll_no ?? 9999) - (b.roll_no ?? 9999) || a.name.localeCompare(b.name));
const classes = () => S.set?.classes || DEF_CLASSES;
const secOpts = () => S.secs.filter((b) => b.active).map((b) => [b.id, b.name]);
const noYear = () => `<div class="card empty"><h3 style="margin-top:0">Set up your academic year</h3><p class="muted">Classes, sections and fees belong to a year (for example 2026-27, April to March).</p>
  ${owner() ? `<button class="btn primary" data-sc="year">Set academic year</button>` : `<p class="muted small">Ask the owner to set the academic year.</p>`}</div>`;
const studentPick = (id = "sp", list = S.students.filter((s) => s.status === "active")) => `<input id="${id}-q" list="${id}-l" placeholder="Type a name or admission no." autocomplete="off"><datalist id="${id}-l">${list.map((s) => `<option value="${esc(s.name)} · #${s.admission_no}${secOf(s.id) ? " · " + esc(secOf(s.id).name) : ""}"></option>`).join("")}</datalist>`;
const pickedStudent = (id, m = document) => { const v = m.querySelector(`#${id}-q`).value, no = +(/#(\d+)/.exec(v) || [])[1]; return S.students.find((s) => s.admission_no === no) || null; };
function parentsSheet(title, list, text) {
  const seen = new Set(), ppl = list.filter((s) => s.parent_phone && !seen.has(s.parent_phone) && seen.add(s.parent_phone));
  const m = openModal(`<div class="modal-head"><h2>${esc(title)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="field"><label for="ps-txt">Message</label><textarea id="ps-txt" rows="5">${esc(text)}</textarea></div>
    <p class="small muted">${ppl.length} parent${ppl.length === 1 ? "" : "s"}. Tap each to open WhatsApp with this message.${A.hasMod("bulk_whatsapp") ? " To send to everyone at once, use WhatsApp → Broadcast." : ""}</p>
    <div class="list" id="ps-list">${ppl.map((s) => `<a class="item" target="_blank" rel="noopener" data-ph="${esc(s.parent_phone)}" data-n="${esc(first(s.name))}" href="#"><div class="grow"><b>${esc(s.name)}</b><span class="muted small">${esc(s.parent_name || "")} · ${esc(prettyPhone(s.parent_phone))}</span></div><span class="btn sm wa">Send</span></a>`).join("")}</div>`, { wide: true });
  $$("#ps-list a", m).forEach((a) => (a.onclick = () => { a.href = wa(a.dataset.ph, m.querySelector("#ps-txt").value.replaceAll("{name}", a.dataset.n)); a.style.opacity = 0.55; }));
}

/* ---------------------------------------------------------------- Classes & year */
async function drawClasses() {
  const el = $("#sc-view"); await load();
  if (!S.y) { el.innerHTML = noYear(); return; }
  const byClass = {}; S.secs.forEach((b) => (byClass[b.class_name] = byClass[b.class_name] || []).push(b));
  const total = S.secs.reduce((a, b) => a + inSec(b.id).length, 0);
  el.innerHTML = `<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:14px"><div class="grow"><b style="font-size:18px">${esc(S.y.name)}</b>
      <div class="muted small">${fmtDate(S.y.starts)} – ${fmtDate(S.y.ends)} · ${S.secs.length} section${S.secs.length === 1 ? "" : "s"} · ${total} student${total === 1 ? "" : "s"}</div></div>
      ${owner() ? `<button class="btn sm" data-sc="year" data-id="${S.y.id}">Edit year</button><button class="btn sm" data-sc="classlist">Class list</button><button class="btn sm" data-sc="promote">Promote to next year</button>` : ""}
      ${A.can("classes") ? `<button class="btn primary sm" data-sc="sec-add">+ Add sections</button>` : ""}</div>
    ${S.secs.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px">${Object.entries(byClass).map(([c, list]) => `<div class="card"><b>${esc(c)}</b>
      <div class="list" style="margin-top:8px">${list.map((b) => `<button class="item" data-sc="sec" data-id="${b.id}" style="width:100%;text-align:left;font:inherit;background:none;border:0;border-top:1px solid var(--line);cursor:pointer"><div class="grow"><b>Section ${esc(b.section || "—")}</b><span class="muted small">${esc(b.teacher || "No class teacher")}</span></div><span class="pill">${inSec(b.id).length}</span></button>`).join("")}</div></div>`).join("")}</div>`
      : `<div class="card empty">No sections yet. Add sections like Class 5 A, B and C, then admit students into them.</div>`}`;
}
function yearForm(y = null) {
  const now = new Date(), sy = now.getMonth() >= 2 ? now.getFullYear() : now.getFullYear() - 1;
  formModal({ title: y ? "Academic year" : "Set academic year", submitLabel: "Save",
    values: y || { name: `${sy}-${String(sy + 1).slice(2)}`, starts: `${sy}-04-01`, ends: `${sy + 1}-03-31` },
    fields: [{ key: "name", label: "Name", required: true, placeholder: "2026-27" }, { key: "starts", label: "Starts", type: "date", required: true }, { key: "ends", label: "Ends", type: "date", required: true }],
    onSave: async (v) => { await rpc("sc_year_save", { p_business: BID(), p: { ...v, ...(y ? { id: y.id } : {}) } }); toast("Saved"); A.softRender(); } });
}
function secAdd() {
  formModal({ title: "Add sections", submitLabel: "Add", values: { sections: "A" },
    fields: [{ key: "class", label: "Class", type: "select", options: classes() }, { key: "sections", label: "Sections", placeholder: "A, B, C", help: "Separate with commas. Leave empty if the class has one section." },
      { key: "teacher", label: "Class teacher (optional)" }],
    onSave: async (v) => { const n = await rpc("sc_sections_add", { p_business: BID(), p_class: v.class, p_sections: String(v.sections || "").split(/[,\s]+/).filter(Boolean), p_teacher: v.teacher || "" });
      toast(n ? `${n} section${n === 1 ? "" : "s"} added` : "Those sections already exist"); A.softRender(); } });
}
function classList() {
  formModal({ title: "Classes in your school", submitLabel: "Save", values: { classes: classes() },
    fields: [{ key: "classes", label: "Classes, lowest first", type: "lines", full: true, help: "Promotion moves each student to the next class in this list. The last class passes out." }],
    onSave: async (v) => { await rpc("sc_settings_save", { p_business: BID(), p: { classes: v.classes } }); toast("Saved"); A.softRender(); } });
}
async function secSheet(bid) {
  const b = S.secs.find((x) => x.id === bid), list = inSec(bid);
  const m = openModal(`<div class="modal-head"><h2>${esc(b.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">${A.can("classes") ? `<button class="btn sm" data-sc="sec-edit" data-id="${bid}">Class teacher & room</button><button class="btn sm" data-sc="roll-az" data-id="${bid}">Roll numbers A–Z</button>` : ""}
      <button class="btn sm wa" data-sc="sec-wa" data-id="${bid}">Message parents</button><a class="btn sm" href="#catt" data-close>Attendance</a></div>
    ${list.length ? `<div class="table-wrap"><table style="min-width:0"><thead><tr><th style="width:70px">Roll</th><th>Student</th><th>Parent</th></tr></thead><tbody>
      ${list.map((s) => `<tr><td><input class="roll" data-e="${s.eid}" type="number" min="1" value="${s.roll_no ?? ""}" style="width:60px" aria-label="Roll number of ${esc(s.name)}" ${A.can("classes") ? "" : "disabled"}></td><td><b>${esc(s.name)}</b><br><span class="small muted">Adm. #${s.admission_no}</span></td><td class="small">${esc(s.parent_name || "")}<br>${esc(prettyPhone(s.parent_phone || ""))}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No students yet. Admit students from Students → New admission and choose ${esc(b.name)}.</p>`}`, { wide: true });
  $$(".roll", m).forEach((i) => (i.onchange = () => guard(null, async () => { await q(sb.from("cl_enrolments").update({ roll_no: i.value ? +i.value : null }).eq("id", i.dataset.e)); const e = S.enrol.find((x) => x.id === i.dataset.e); if (e) e.roll_no = i.value ? +i.value : null; toast("Saved"); })));
}
function secEdit(bid) {
  const b = S.secs.find((x) => x.id === bid);
  formModal({ title: b.name, values: b, fields: [{ key: "teacher", label: "Class teacher" }, { key: "room", label: "Room" }],
    onSave: async (v) => { await q(sb.from("cl_batches").update({ teacher: v.teacher || "", room: v.room || "" }).eq("id", bid)); toast("Saved"); A.softRender(); } });
}
async function promote() {
  const y = S.y, ny = new Date(y.ends); ny.setDate(ny.getDate() + 1);
  const ne = new Date(ny); ne.setFullYear(ne.getFullYear() + 1); ne.setDate(ne.getDate() - 1);
  const iso = (d) => d.toISOString().slice(0, 10), sy = ny.getFullYear();
  const list = S.secs.flatMap((b) => inSec(b.id).map((s) => ({ ...s, sec: b })));
  const last = classes()[classes().length - 1];
  const m = openModal(`<div class="modal-head"><h2>Promote to next year</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">Every student moves up one class into the same section letter. ${esc(last)} passes out. Fee heads are copied to the new year; you can change amounts after.</p>
    <div class="fields"><div class="field"><label for="pr-n">New year</label><input id="pr-n" value="${sy}-${String(sy + 1).slice(2)}"></div>
      <div class="field"><label for="pr-s">Starts</label><input id="pr-s" type="date" value="${iso(ny)}"></div><div class="field"><label for="pr-e">Ends</label><input id="pr-e" type="date" value="${iso(ne)}"></div></div>
    <h3 style="font-size:15px;margin:14px 0 6px">Students who repeat their class</h3><p class="small muted" style="margin-top:0">Tick only students who are not promoted.</p>
    <div class="list" style="max-height:260px;overflow:auto">${list.map((s) => `<label class="item check" style="margin:0"><input type="checkbox" value="${s.id}"> <span class="grow">${esc(s.name)} <span class="muted small">${esc(s.sec.name)}</span></span></label>`).join("") || `<p class="muted">No students.</p>`}</div>
    <p class="err" id="pr-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pr-go">Promote ${list.length} students</button></div>`, { wide: true });
  m.querySelector("#pr-go").onclick = async (e) => {
    const hold = $$("input[type=checkbox]:checked", m).map((x) => x.value);
    if (!(await confirmBox(`Start ${m.querySelector("#pr-n").value}?`, `${list.length - hold.length} students move up, ${hold.length} repeat. ${S.y.name} sections close. This can't be undone in one click.`, "Promote"))) return;
    await guard(e.target, async () => { const r = await rpc("sc_promote", { p_business: BID(), p_new: { name: m.querySelector("#pr-n").value.trim(), starts: m.querySelector("#pr-s").value, ends: m.querySelector("#pr-e").value }, p_hold: hold });
      closeModal(); toast(`${r.promoted} promoted, ${r.repeating} repeating, ${r.passed_out} passed out`); A.softRender(); });
  };
}

/* ---------------------------------------------------------------- Fee structure */
async function drawFeeSet() {
  const el = $("#sf-view"); await load();
  if (!S.y) { el.innerHTML = noYear(); return; }
  const [heads, cons, gw] = await Promise.all([
    q(sb.from("sc_fee_heads").select("*").eq("year_id", S.y.id).order("sort").order("created_at")),
    q(sb.from("sc_concessions").select("*").eq("business_id", BID()).order("created_at", { ascending: false })),
    feesOk() ? rpc("sc_gateway", { p_business: BID() }).catch(() => null) : null]);
  S.heads = heads;
  const yearly = (h) => +h.amount * Math.max(1, (h.months || []).length);
  const st = S.set || {};
  el.innerHTML = `<div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><h3 style="margin:0">Fee heads · ${esc(S.y.name)}</h3>
      <div class="row" style="gap:8px">${feesOk() ? `<button class="btn sm" data-sc="fee-run">Raise due fees now</button><button class="btn primary sm" data-sc="head">+ Fee head</button>` : ""}</div></div>
    ${heads.length ? `<div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Fee</th><th style="text-align:right">Amount</th><th>Due in</th><th>Classes</th><th style="text-align:right">Per year</th><th></th></tr></thead><tbody>
      ${heads.map((h) => `<tr style="${h.active ? "" : "opacity:.5"}"><td><b>${esc(h.name)}</b></td><td class="num" style="text-align:right">${inr(h.amount)}</td><td class="small">${(h.months || []).length ? h.months.map((x) => MON[x - 1]).join(", ") : "Once a year"}</td>
        <td class="small">${(h.classes || []).length ? esc(h.classes.join(", ")) : "All"}</td><td class="num" style="text-align:right">${inr(yearly(h))}</td><td style="text-align:right">${feesOk() ? `<button class="btn sm" data-sc="head" data-id="${h.id}">Edit</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">Add your fees: Tuition fee (monthly or quarterly), Admission fee, Annual charges, Exam fee… Each is raised on its months for every student of those classes.</p>`}</div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
    <div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Concessions</h3>${feesOk() ? `<button class="btn sm" data-sc="con">+ Add</button>` : ""}</div>
      ${cons.length ? `<div class="list" style="margin-top:8px">${cons.map((c) => `<div class="item"><div class="grow"><b>${esc(stu(c.student_id)?.name || "")}</b><span class="muted small">${c.kind === "pct" ? +c.value + "%" : inr(c.value)} off ${esc(c.head_name || "every fee")}${c.reason ? " · " + esc(c.reason) : ""}</span></div>${feesOk() ? `<button class="btn sm ghost" data-sc="con-del" data-id="${c.id}">Remove</button>` : ""}</div>`).join("")}</div>`
        : `<p class="muted small">Sibling, staff ward, merit or RTE discounts. Applied to fees raised from now on.</p>`}</div>
    <div class="card"><h3 style="margin-top:0">Late fee</h3>${owner() ? `<div class="fields"><div class="field"><label for="sf-lf">Late fee (₹, once per fee)</label><input id="sf-lf" type="number" min="0" value="${+st.late_fee || 0}"></div>
      <div class="field"><label for="sf-la">Days after due date</label><input id="sf-la" type="number" min="0" max="90" value="${st.late_after ?? 10}"></div></div><button class="btn sm" data-sc="late-save">Save</button><p class="small muted">0 = no late fee. Due day of month: ${st.due_day || 5} (change in Fees → Settings).</p>`
      : `<p>${+st.late_fee ? `${inr(st.late_fee)} after ${st.late_after} days` : "No late fee"}</p>`}</div>
    ${feesOk() ? `<div class="card"><h3 style="margin-top:0">Online fee payment</h3><p class="small muted" style="margin-top:0">Parents pay from their link by UPI, card or net banking. Money goes straight to your own Razorpay account and the receipt is made automatically.</p>
      ${gw?.razorpay ? `<p>Razorpay key <b>${esc(gw.key_id || "")}…</b> saved.</p><label class="check"><input type="checkbox" id="sf-on" ${st.online_pay ? "checked" : ""} ${owner() ? "" : "disabled"}> Show "Pay online" on parent links</label>` : `<p class="small">No Razorpay keys yet.</p>`}
      ${owner() ? `<div class="row" style="gap:8px;margin-top:8px"><button class="btn sm" data-sc="rzp">${gw?.razorpay ? "Change keys" : "Add Razorpay keys"}</button>${gw?.razorpay ? `<button class="btn sm ghost" data-sc="rzp-del">Remove</button>` : ""}</div>` : ""}</div>` : ""}
    </div>`;
  const on = $("#sf-on"); if (on) on.onchange = () => guard(on, async () => { await rpc("sc_settings_save", { p_business: BID(), p: { online_pay: on.checked } }); toast(on.checked ? "Parents can pay online" : "Online payment off"); S.set && (S.set.online_pay = on.checked); }).then(() => {});
}
function headForm(id) {
  const h = (S.heads || []).find((x) => x.id === id);
  formModal({ title: h ? h.name : "New fee head", submitLabel: "Save", values: h ? { ...h, months: (h.months || []).map(String), active: h.active } : { months: [], classes: [], active: true },
    fields: [{ key: "name", label: "Fee name", required: true, placeholder: "Tuition fee" }, { key: "amount", label: "Amount per instalment (₹)", type: "number", min: 0, required: true },
      { key: "months", label: "Due in these months (none = once a year)", type: "multiselect", full: true, options: MON.map((x, i) => [String(i + 1), x]) },
      { key: "classes", label: "For classes (none = all)", type: "multiselect", full: true, options: classes().map((c) => [c, c]) },
      { key: "active", label: "Active", type: "checkbox" }],
    onSave: async (v) => { const row = { name: v.name.trim(), amount: +v.amount || 0, months: (v.months || []).map(Number).sort((a, b) => a - b), classes: v.classes || [], active: !!v.active };
      if (h) await q(sb.from("sc_fee_heads").update(row).eq("id", h.id)); else await q(sb.from("sc_fee_heads").insert({ business_id: BID(), year_id: S.y.id, ...row }));
      toast("Saved. Fees are raised on their months (or tap Raise due fees now)."); A.softRender(); },
    extraFoot: h ? `<button type="button" class="btn ghost danger" data-sc="head-del" data-id="${h.id}" style="margin-right:auto">Delete</button>` : "" });
}
function conForm() {
  const m = openModal(`<div class="modal-head"><h2>Add concession</h2><button class="btn ghost" data-close>Close</button></div><form id="cn-f"><div class="fields">
    <div class="field" style="grid-column:1/-1"><label for="cn-q">Student</label>${studentPick("cn")}</div>
    <div class="field"><label for="cn-h">On</label><select id="cn-h"><option value="">Every fee</option>${[...new Set((S.heads || []).map((h) => h.name))].map((n) => `<option>${esc(n)}</option>`).join("")}</select></div>
    <div class="field"><label for="cn-k">Type</label><select id="cn-k"><option value="pct">% off</option><option value="amt">₹ off each instalment</option></select></div>
    <div class="field"><label for="cn-v">Value</label><input id="cn-v" type="number" min="1" required></div>
    <div class="field"><label for="cn-r">Reason</label><input id="cn-r" list="cn-rl" placeholder="Sibling"><datalist id="cn-rl"><option>Sibling</option><option>Staff ward</option><option>Merit</option><option>RTE</option></datalist></div>
    </div><p class="err" id="cn-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add</button></div></form>`);
  m.querySelector("#cn-f").onsubmit = async (e) => { e.preventDefault(); try { const s = pickedStudent("cn", m); if (!s) throw new Error("Choose a student from the list");
    await q(sb.from("sc_concessions").insert({ business_id: BID(), student_id: s.id, head_name: m.querySelector("#cn-h").value, kind: m.querySelector("#cn-k").value, value: +m.querySelector("#cn-v").value, reason: m.querySelector("#cn-r").value.trim() }));
    closeModal(); toast("Concession added"); A.softRender(); } catch (x) { m.querySelector("#cn-err").textContent = /unique|duplicate|already exists/i.test(x.message) ? "This student already has a concession on that fee" : x.message; } };
}
function rzpForm() {
  formModal({ title: "Razorpay keys", submitLabel: "Save keys",
    fields: [{ key: "id", label: "Key ID", required: true, placeholder: "rzp_live_…" }, { key: "secret", label: "Key secret", type: "password", required: true, help: "Razorpay Dashboard → Account & Settings → API keys. The secret is stored on the server and never shown again." }],
    onSave: async (v) => { await rpc("fd_keys_save", { p_business: BID(), p_provider: "razorpay", p_key_id: v.id.trim(), p_secret: v.secret.trim(), p_extra: "" }); toast("Keys saved"); A.softRender(); } });
}

/* ---------------------------------------------------------------- Report cards */
async function drawReport() {
  const el = $("#sr-view"); await load();
  if (!S.y) { el.innerHTML = noYear(); return; }
  S.rSec = S.rSec && S.secs.some((b) => b.id === S.rSec) ? S.rSec : S.secs[0]?.id;
  if (!S.rSec) { el.innerHTML = `<div class="card empty">Add classes & sections first.</div>`; return; }
  const list = inSec(S.rSec), cards = await Promise.all(list.map((s) => rpc("sc_report_card", { p_business: BID(), p_student: s.id }).catch(() => null)));
  const terms = [...new Set(cards.flatMap((c) => (c?.terms || []).map((t) => t.term)))];
  S.rTerm = terms.includes(S.rTerm) ? S.rTerm : terms[terms.length - 1];
  S.rCards = Object.fromEntries(list.map((s, i) => [s.id, cards[i]]));
  el.innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><select id="sr-sec" style="width:auto" aria-label="Section">${S.secs.map((b) => `<option value="${b.id}" ${b.id === S.rSec ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>
      ${terms.length ? `<select id="sr-term" style="width:auto" aria-label="Term">${terms.map((t) => `<option ${t === S.rTerm ? "selected" : ""}>${esc(t)}</option>`).join("")}</select><button class="btn sm" data-sc="rc-print">Print all report cards</button>` : ""}
      <a class="btn sm" href="#ctests">Exams & marks</a></div>
    ${terms.length ? `<div class="table-wrap"><table><thead><tr><th>Roll</th><th>Student</th><th style="text-align:right">Marks</th><th style="text-align:right">%</th><th>Grade</th><th>Rank</th><th>Teacher's remark</th><th></th></tr></thead><tbody>
      ${list.map((s) => { const t = (S.rCards[s.id]?.terms || []).find((x) => x.term === S.rTerm);
        return `<tr><td>${s.roll_no ?? ""}</td><td><b>${esc(s.name)}</b></td><td class="num" style="text-align:right">${t ? `${+t.total}/${+t.max}` : "—"}</td><td class="num" style="text-align:right">${t?.pct ?? "—"}</td><td><b>${esc(t?.grade || "")}</b></td><td>${t ? `${t.rank}/${t.of}` : ""}</td>
          <td><input class="rk" data-s="${s.id}" maxlength="400" value="${esc(t?.remark || "")}" placeholder="Add a remark" style="min-width:200px" ${A.can("classes") ? "" : "disabled"}></td>
          <td style="white-space:nowrap"><button class="btn sm" data-sc="rc-one" data-id="${s.id}">Print</button> ${s.parent_phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(wa(s.parent_phone, `Dear ${s.parent_name || "parent"}, ${first(s.name)}'s ${S.rTerm} report card is ready${t ? `: ${t.pct}% (${t.grade})` : ""}. See it here: ${link(s)} – ${biz().name}`))}">Send</a>` : ""}</td></tr>`; }).join("")}</tbody></table></div>`
      : `<div class="card empty">No exam marks yet. In Exams & marks, add a test with a subject and choose the term (for example Term 1 · Maths). Report cards build themselves from those marks.</div>`}`;
  $("#sr-sec").onchange = (e) => { S.rSec = e.target.value; drawReport(); };
  $("#sr-term") && ($("#sr-term").onchange = (e) => { S.rTerm = e.target.value; drawReport(); });
  $$(".rk", el).forEach((i) => (i.onchange = () => guard(null, async () => { await q(sb.from("sc_remarks").upsert({ student_id: i.dataset.s, year_id: S.y.id, term: S.rTerm, business_id: BID(), remark: i.value.trim() }, { onConflict: "student_id,year_id,term" })); toast("Remark saved"); })));
}
const schoolHead = () => { const b = biz(), sc = S.set?.school || {}; return `<div style="text-align:center;border-bottom:2px solid #16203a;padding-bottom:8px;margin-bottom:12px"><div style="font-size:22px;font-weight:800">${esc(b.name)}</div>
  <div style="font-size:12.5px;color:#444">${esc([b.address, b.city].filter(Boolean).join(", "))}${b.phone ? " · " + esc(b.phone) : ""}</div>${sc.board || sc.affiliation_no ? `<div style="font-size:12px;color:#444">${esc([sc.board, sc.affiliation_no ? "Affiliation No. " + sc.affiliation_no : "", sc.school_code ? "School code " + sc.school_code : ""].filter(Boolean).join(" · "))}</div>` : ""}</div>`; };
function cardHTML(s, c) {
  const terms = (c?.terms || []);
  return `<div style="page-break-after:always;font-family:system-ui,sans-serif;color:#16203a">${schoolHead()}<h2 style="text-align:center;margin:0 0 10px;font-size:17px">Report card ${esc(c?.year?.name || "")}</h2>
    <table style="margin-bottom:10px"><tr><td style="border:0">Name: <b>${esc(s.name)}</b></td><td style="border:0">Class: <b>${esc(c?.class?.name || "")}</b></td><td style="border:0">Roll no: <b>${c?.roll_no ?? "—"}</b></td></tr>
      <tr><td style="border:0">Adm. no: <b>${s.admission_no}</b></td><td style="border:0">Father: <b>${esc(s.father_name || s.parent_name || "")}</b></td><td style="border:0">Attendance: <b>${c?.attendance?.days ? `${c.attendance.present}/${c.attendance.days}` : "—"}</b></td></tr></table>
    ${terms.map((t) => `<h3 style="font-size:14px;margin:12px 0 4px">${esc(t.term)}</h3><table><thead><tr><th>Subject</th><th>Marks</th><th>%</th><th>Grade</th></tr></thead><tbody>${t.subjects.map((r) => `<tr><td>${esc(r.subject)}</td><td>${+r.marks}/${+r.max}</td><td>${r.pct ?? ""}</td><td><b>${esc(r.grade)}</b></td></tr>`).join("")}
      <tr><td><b>Total</b></td><td><b>${+t.total}/${+t.max}</b></td><td><b>${t.pct ?? ""}</b></td><td><b>${esc(t.grade)}</b></td></tr></tbody></table><p style="font-size:12.5px;margin:4px 0">Rank ${t.rank} of ${t.of}${t.remark ? ` · Remark: ${esc(t.remark)}` : ""}</p>`).join("") || "<p>No marks yet.</p>"}
    <div style="display:flex;justify-content:space-between;margin-top:50px;font-size:13px"><span>Class teacher</span><span>Parent</span><span>Principal</span></div></div>`;
}

/* ---------------------------------------------------------------- Homework & notices */
async function drawHw() {
  const el = $("#sh-view"); await load();
  const posts = await q(sb.from("sc_posts").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(100));
  const secName = (ids) => (ids || []).length ? ids.map((id) => S.allSecs.find((b) => b.id === id)?.name || "").filter(Boolean).join(", ") : "Whole school";
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">${A.can("classes") ? `<button class="btn primary" data-sc="post" data-id="homework">+ Homework</button><button class="btn" data-sc="post" data-id="circular">+ Notice / circular</button>` : ""}</div>
    ${posts.length ? `<div class="list">${posts.map((p) => `<div class="item" style="align-items:flex-start"><div class="grow"><span class="pill ${p.kind === "homework" ? "info" : "warn"}">${p.kind === "homework" ? "Homework" : "Notice"}</span> <b>${esc(p.title)}</b>
      <div class="small muted">${esc(secName(p.batch_ids))}${p.subject ? " · " + esc(p.subject) : ""} · ${fmtDate(p.created_at)}${p.due_date ? " · submit by " + fmtDate(p.due_date) : ""}</div>${p.body ? `<p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(p.body)}</p>` : ""}</div>
      <div class="row" style="gap:6px"><button class="btn sm wa" data-sc="post-wa" data-id="${p.id}">Tell parents</button>${A.can("classes") ? `<button class="btn sm ghost" data-sc="post-del" data-id="${p.id}">Delete</button>` : ""}</div></div>`).join("")}</div>`
      : `<div class="card empty">Post homework for a section or a notice for the whole school. Parents see it on their link, and you can WhatsApp it to them in a tap.</div>`}`;
  S.posts = posts;
}
function postForm(kind) {
  formModal({ title: kind === "homework" ? "New homework" : "New notice", submitLabel: "Post", values: { batch_ids: [], due_date: kind === "homework" ? todayISO() : "" },
    fields: [{ key: "batch_ids", label: kind === "homework" ? "Sections" : "For (none = whole school)", type: "multiselect", full: true, options: secOpts() },
      ...(kind === "homework" ? [{ key: "subject", label: "Subject", placeholder: "Maths" }, { key: "due_date", label: "Submit by", type: "date" }] : []),
      { key: "title", label: kind === "homework" ? "Homework" : "Title", required: true, full: true, placeholder: kind === "homework" ? "Exercise 4.2, Q1 to Q10" : "School closed on Monday" },
      { key: "body", label: "Details (optional)", type: "textarea", full: true }],
    onSave: async (v) => { if (kind === "homework" && !(v.batch_ids || []).length) throw new Error("Choose the section");
      const p = await q(sb.from("sc_posts").insert({ business_id: BID(), kind, batch_ids: v.batch_ids || [], subject: v.subject || "", title: v.title.trim(), body: v.body || "", due_date: v.due_date || null }).select("*").single());
      toast("Posted. Parents see it on their link."); A.softRender(); setTimeout(() => postWa(p), 60); } });
}
function postWa(p) {
  const list = (p.batch_ids || []).length ? p.batch_ids.flatMap(inSec) : S.students.filter((s) => s.status === "active");
  const text = p.kind === "homework" ? `Homework for {name}${p.subject ? ` (${p.subject})` : ""}: ${p.title}${p.body ? "\n" + p.body : ""}${p.due_date ? `\nSubmit by ${fmtDate(p.due_date)}.` : ""}\n– ${biz().name}`
    : `Dear parent, ${p.title}${p.body ? "\n" + p.body : ""}\n– ${biz().name}`;
  parentsSheet(p.kind === "homework" ? "Send homework to parents" : "Send notice to parents", list, text);
}

/* ---------------------------------------------------------------- Transport */
async function drawBus() {
  const el = $("#sb-view"); await load();
  const [routes, tr] = await Promise.all([q(sb.from("sc_routes").select("*").eq("business_id", BID()).order("name")), q(sb.from("sc_transport").select("*").eq("business_id", BID()).eq("active", true))]);
  Object.assign(S, { routes, tr });
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px">${A.can("classes") ? `<button class="btn primary" data-sc="route">+ Route</button>${routes.length ? `<button class="btn" data-sc="bus-add">+ Add student to a bus</button>` : ""}` : ""}</div>
    ${routes.length ? `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">${routes.map((r) => { const kids = tr.filter((t) => t.route_id === r.id);
      return `<div class="card" style="${r.active ? "" : "opacity:.6"}"><div class="row" style="justify-content:space-between;gap:8px"><div><b style="font-size:16px">${esc(r.name)}</b><div class="small muted">${esc([r.vehicle_no, r.driver_name, r.driver_phone ? prettyPhone(r.driver_phone) : ""].filter(Boolean).join(" · "))}</div></div><span class="pill">${kids.length}</span></div>
        <div class="small" style="margin:8px 0">${(r.stops || []).map((s) => `${esc(s.name)}${s.time ? " " + esc(s.time) : ""}${+s.fee ? " · " + inr(s.fee) : ""}`).join("<br>") || "No stops yet"}</div>
        <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-sc="bus-list" data-id="${r.id}">Students</button><button class="btn sm wa" data-sc="bus-wa" data-id="${r.id}">Message parents</button>${A.can("classes") ? `<button class="btn sm ghost" data-sc="route" data-id="${r.id}">Edit</button>` : ""}</div></div>`; }).join("")}</div>`
      : `<div class="card empty">Add your bus routes with stops, pickup times and monthly fee. Students on a bus get the transport fee raised every month automatically.</div>`}`;
}
function routeForm(id) {
  const r = (S.routes || []).find((x) => x.id === id);
  formModal({ title: r ? r.name : "New route", submitLabel: "Save",
    values: r ? { ...r, stops: (r.stops || []).map((s) => [s.name, s.time, s.fee].filter((x) => x !== "" && x != null).join(", ")), months: (r.months || []).map(String) } : { months: ["4", "5", "6", "7", "8", "9", "10", "11", "12", "1", "2", "3"], active: true, stops: [] },
    fields: [{ key: "name", label: "Route name", required: true, placeholder: "Route 1 – Baner" }, { key: "vehicle_no", label: "Bus / van number" }, { key: "driver_name", label: "Driver" }, { key: "driver_phone", label: "Driver's phone" },
      { key: "stops", label: "Stops: name, pickup time, monthly fee", type: "lines", full: true, help: "One per line, for example: Baner Road, 07:10, 900" },
      { key: "months", label: "Fee charged in", type: "multiselect", full: true, options: MON.map((x, i) => [String(i + 1), x]) }, { key: "active", label: "Running", type: "checkbox" }],
    onSave: async (v) => { const stops = (v.stops || []).map((l) => { const [name, time = "", fee = ""] = l.split(",").map((x) => x.trim()); return { name, time, fee: +String(fee).replace(/[^\d.]/g, "") || 0 }; }).filter((s) => s.name);
      const row = { name: v.name.trim(), vehicle_no: v.vehicle_no || "", driver_name: v.driver_name || "", driver_phone: String(v.driver_phone || "").replace(/\D/g, ""), stops, months: (v.months || []).map(Number), active: !!v.active };
      if (r) await q(sb.from("sc_routes").update(row).eq("id", r.id)); else await q(sb.from("sc_routes").insert({ business_id: BID(), ...row }));
      toast("Saved"); A.softRender(); } });
}
function busAdd(pre = {}) {
  const rs = S.routes.filter((r) => r.active);
  const m = openModal(`<div class="modal-head"><h2>Add student to a bus</h2><button class="btn ghost" data-close>Close</button></div><form id="ba-f"><div class="fields">
    <div class="field" style="grid-column:1/-1"><label for="ba-q">Student</label>${studentPick("ba")}</div>
    <div class="field"><label for="ba-r">Route</label><select id="ba-r">${rs.map((r) => `<option value="${r.id}" ${pre.route === r.id ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></div>
    <div class="field"><label for="ba-s">Stop</label><select id="ba-s"></select></div>
    <div class="field"><label for="ba-f2">Monthly fee (₹)</label><input id="ba-f2" type="number" min="0"></div>
    <div class="field"><label for="ba-d">From</label><input id="ba-d" type="date" value="${todayISO()}"></div>
    </div><p class="err" id="ba-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add</button></div></form>`);
  const g = (x) => m.querySelector(x), stops = () => rs.find((r) => r.id === g("#ba-r").value)?.stops || [];
  const fill = () => { g("#ba-s").innerHTML = stops().map((s, i) => `<option value="${i}">${esc(s.name)}${s.time ? " · " + esc(s.time) : ""}</option>`).join(""); g("#ba-f2").value = +stops()[0]?.fee || 0; };
  g("#ba-r").onchange = fill; g("#ba-s").onchange = () => (g("#ba-f2").value = +stops()[+g("#ba-s").value]?.fee || 0); fill();
  g("#ba-f").onsubmit = async (e) => { e.preventDefault(); try { const s = pickedStudent("ba", m); if (!s) throw new Error("Choose a student from the list");
    await q(sb.from("sc_transport").upsert({ student_id: s.id, business_id: BID(), route_id: g("#ba-r").value, stop: stops()[+g("#ba-s").value]?.name || "", fee: +g("#ba-f2").value || 0, starts: g("#ba-d").value || todayISO(), active: true }, { onConflict: "student_id" }));
    closeModal(); toast(`${s.name} added to the bus`); A.softRender(); } catch (x) { g("#ba-err").textContent = x.message; } };
}
function busList(rid) {
  const r = S.routes.find((x) => x.id === rid), kids = S.tr.filter((t) => t.route_id === rid).map((t) => ({ ...t, s: stu(t.student_id) })).filter((t) => t.s);
  openModal(`<div class="modal-head"><h2>${esc(r.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    ${kids.length ? `<div class="table-wrap"><table style="min-width:0"><thead><tr><th>Student</th><th>Stop</th><th style="text-align:right">Fee</th><th></th></tr></thead><tbody>${kids.map((t) => `<tr><td><b>${esc(t.s.name)}</b><br><span class="small muted">${esc(secOf(t.s.id)?.name || "")} · ${esc(prettyPhone(t.s.parent_phone || ""))}</span></td><td class="small">${esc(t.stop)}</td><td class="num" style="text-align:right">${inr(t.fee)}</td>
      <td style="text-align:right">${A.can("classes") ? `<button class="btn sm ghost" data-sc="bus-off" data-id="${t.student_id}">Remove</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No students on this bus yet.</p>`}
    ${A.can("classes") ? `<div class="modal-foot"><button class="btn primary" data-sc="bus-add" data-id="${rid}">+ Add student</button></div>` : ""}`, { wide: true });
}

/* ---------------------------------------------------------------- Certificates & ID cards */
const CERT = { tc: "Transfer certificate", bonafide: "Bonafide certificate", character: "Character certificate" };
async function drawCert() {
  const el = $("#st-certs"); await load();
  const certs = await q(sb.from("sc_certs").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(200)); S.certs = certs;
  el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin-bottom:14px">
    <div class="card"><h3 style="margin-top:0">Issue a certificate</h3><div class="row" style="gap:8px;flex-wrap:wrap">${A.can("classes") ? `<button class="btn" data-sc="cert" data-id="bonafide">Bonafide</button><button class="btn" data-sc="cert" data-id="character">Character</button>${owner() ? `<button class="btn" data-sc="cert" data-id="tc">Transfer certificate (TC)</button>` : ""}` : ""}</div>
      <p class="small muted">Numbered automatically. A TC marks the student as left and stops their fees and bus.</p></div>
    <div class="card"><h3 style="margin-top:0">Student ID cards</h3><div class="row" style="gap:8px"><select id="id-sec" style="width:auto" aria-label="Section">${S.secs.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("")}</select><button class="btn" data-sc="idcards" ${S.secs.length ? "" : "disabled"}>Print ID cards</button></div>
      <p class="small muted">8 cards per A4 page with photo, class, blood group and a QR code to the parent link. Add photos in each student's details.</p></div>
    <div class="card"><h3 style="margin-top:0">School details on certificates</h3><p class="small">${esc([S.set?.school?.board, S.set?.school?.affiliation_no && "Affiliation " + S.set.school.affiliation_no, S.set?.school?.principal && "Principal " + S.set.school.principal].filter(Boolean).join(" · ") || "Not added yet")}</p>${owner() ? `<button class="btn sm" data-sc="school-info">Edit</button>` : ""}</div></div>
    ${certs.length ? `<div class="table-wrap"><table><thead><tr><th>No.</th><th>Certificate</th><th>Student</th><th>Issued</th><th></th></tr></thead><tbody>${certs.map((c) => `<tr><td class="num">${c.cert_no}</td><td>${CERT[c.kind]}</td><td>${esc(stu(c.student_id)?.name || "")}</td><td class="small">${fmtDate(c.issued_on)}</td><td style="text-align:right"><button class="btn sm" data-sc="cert-print" data-id="${c.id}">Print</button></td></tr>`).join("")}</tbody></table></div>` : ""}`;
}
function certForm(kind) {
  const m = openModal(`<div class="modal-head"><h2>${CERT[kind]}</h2><button class="btn ghost" data-close>Close</button></div><form id="ce-f"><div class="fields">
    <div class="field" style="grid-column:1/-1"><label for="ce-q">Student</label>${studentPick("ce")}</div>
    ${kind === "bonafide" ? `<div class="field" style="grid-column:1/-1"><label for="ce-p">Purpose</label><input id="ce-p" placeholder="Passport, bank account, scholarship…"></div>` : ""}
    ${kind === "character" ? `<div class="field"><label for="ce-c">Conduct</label><select id="ce-c"><option>Good</option><option>Very good</option><option>Excellent</option><option>Satisfactory</option></select></div>` : ""}
    ${kind === "tc" ? `<div class="field"><label for="ce-l">Date of leaving</label><input id="ce-l" type="date" value="${todayISO()}"></div><div class="field"><label for="ce-r">Reason</label><input id="ce-r" placeholder="Parent's request / moving city"></div>
      <div class="field"><label for="ce-c">Conduct</label><select id="ce-c"><option>Good</option><option>Very good</option><option>Excellent</option><option>Satisfactory</option></select></div><div class="field"><label for="ce-d">Fees paid up to</label><input id="ce-d" placeholder="March 2027"></div>` : ""}
    </div><p class="err" id="ce-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Issue & print</button></div></form>`);
  const g = (x) => m.querySelector(x)?.value?.trim() || "";
  m.querySelector("#ce-f").onsubmit = async (e) => { e.preventDefault(); const btn = m.querySelector("button.primary"); btn.disabled = true;
    try { const s = pickedStudent("ce", m); if (!s) throw new Error("Choose a student from the list");
      if (kind === "tc" && !(await confirmBox(`Issue TC to ${s.name}?`, "The student is marked as left; their fees and bus stop.", "Issue TC", { danger: true }))) { btn.disabled = false; return; }
      const sec = secOf(s.id);
      const data = { class: sec?.name || s.grade || "", year: S.y?.name || "", purpose: g("#ce-p"), conduct: g("#ce-c"), left_on: g("#ce-l") || undefined, reason: g("#ce-r"), fees_upto: g("#ce-d") };
      const c = await rpc("sc_cert_issue", { p_business: BID(), p_student: s.id, p_kind: kind, p: data });
      closeModal(); toast(`${CERT[kind]} no. ${c.cert_no} issued`); printCert(c); A.softRender(); } catch (x) { m.querySelector("#ce-err").textContent = x.message; btn.disabled = false; } };
}
function printCert(c) {
  const s = stu(c.student_id) || {}, d = c.data || {}, b = biz(), pr = S.set?.school?.principal || "";
  const fn = first(s.name), he = s.gender === "F" ? ["She", "her", "daughter", "her"] : s.gender === "M" ? ["He", "his", "son", "him"] : [fn, fn + "'s", "ward", fn];
  const par = s.father_name || s.parent_name || "", of = par ? `, ${he[2]} of <b>${esc(par)}</b>,` : "";
  const body = c.kind === "bonafide" ? `This is to certify that <b>${esc(s.name)}</b>${of} is a bonafide student of this school, studying in <b>${esc(d.class)}</b> in the academic year <b>${esc(d.year)}</b>. ${esc(he[0])} was admitted on ${fmtDate(s.joined)} with admission no. ${s.admission_no}${s.dob ? ` and ${esc(he[1])} date of birth as per school records is <b>${fmtDate(s.dob)}</b>` : ""}.${d.purpose ? `<br><br>This certificate is issued on request for the purpose of <b>${esc(d.purpose)}</b>.` : ""}`
    : c.kind === "character" ? `This is to certify that <b>${esc(s.name)}</b>${of} was a student of this school in <b>${esc(d.class)}</b> (admission no. ${s.admission_no}). During ${esc(he[1])} time here, ${esc(he[1])} conduct and character were <b>${esc(d.conduct || "Good")}</b>. We wish ${esc(he[3])} success in the future.`
    : `<table style="width:100%">${[["Name of student", s.name], ["Father's name", s.father_name || s.parent_name], ["Mother's name", s.mother_name], ["Date of birth", s.dob ? fmtDate(s.dob) : ""], ["Admission no.", s.admission_no], ["Date of admission", fmtDate(s.joined)],
      ["Class last studied", d.class], ["Academic year", d.year], ["Date of leaving", d.left_on ? fmtDate(d.left_on) : fmtDate(c.issued_on)], ["Fees paid up to", d.fees_upto], ["Reason for leaving", d.reason], ["Conduct", d.conduct]]
      .map(([k, v]) => `<tr><td style="width:45%;border:1px solid #bbb">${k}</td><td style="border:1px solid #bbb"><b>${esc(String(v ?? ""))}</b></td></tr>`).join("")}</table>`;
  printHTML(`<div style="font-family:Georgia,serif;color:#16203a;border:3px double #16203a;padding:26px 30px;min-height:240mm;box-sizing:border-box">${schoolHead()}
    <div style="display:flex;justify-content:space-between;font-size:13px"><span>No. ${c.kind.toUpperCase()}/${c.cert_no}</span><span>Date: ${fmtDate(c.issued_on)}</span></div>
    <h2 style="text-align:center;text-decoration:underline;margin:22px 0;font-size:20px">${CERT[c.kind].toUpperCase()}</h2>
    <div style="font-size:15.5px;line-height:1.9">${body}</div>
    <div style="display:flex;justify-content:space-between;margin-top:90px;font-size:14px"><span>Seal</span><span style="text-align:center">${esc(pr)}<br>Principal</span></div></div>`, CERT[c.kind]);
}
function idCards(bid) {
  const b = S.secs.find((x) => x.id === bid), list = inSec(bid), name = biz().name, y = S.y?.name || "";
  if (!list.length) return toast(`No students in ${b.name} yet`, "error");
  printHTML(`<style>.g{display:grid;grid-template-columns:repeat(2,86mm);gap:6mm;justify-content:center}.c{width:86mm;height:54mm;border:1px solid #16203a;border-radius:3mm;overflow:hidden;font-family:system-ui,sans-serif;display:flex;flex-direction:column;break-inside:avoid}
    .h{background:#16203a;color:#fff;padding:2mm 3mm;font-weight:800;font-size:11pt;text-align:center}.h small{display:block;font-weight:400;font-size:7pt;opacity:.8}.b{display:flex;gap:3mm;padding:2.5mm 3mm;flex:1}
    .p{width:20mm;height:25mm;border:1px solid #ccc;border-radius:2mm;object-fit:cover;background:#f2f2f2;display:grid;place-items:center;font-size:7pt;color:#999}.i{flex:1;font-size:8pt;line-height:1.45}.i b{font-size:10.5pt;display:block}.q{width:17mm;height:17mm;align-self:flex-end}</style>
    <div class="g">${list.map((s) => `<div class="c"><div class="h">${esc(name)}<small>Student identity card ${esc(y)}</small></div><div class="b">${s.photo_url ? `<img class="p" src="${esc(s.photo_url)}" alt="">` : `<div class="p">Photo</div>`}
      <div class="i"><b>${esc(s.name)}</b>${esc(b.name)}${s.roll_no ? ` · Roll ${s.roll_no}` : ""}<br>Adm. no. ${s.admission_no}${s.blood_group ? ` · Blood ${esc(s.blood_group)}` : ""}<br>${s.dob ? `DOB ${fmtDate(s.dob)}<br>` : ""}${esc(s.father_name || s.parent_name || "")}<br>${esc(prettyPhone(s.parent_phone || ""))}</div>
      <img class="q" src="${qrDataUrl(link(s), 140)}" alt=""></div></div>`).join("")}</div>`, `ID cards ${b.name}`);
}
function schoolInfo() {
  const sc = S.set?.school || {};
  formModal({ title: "School details", submitLabel: "Save", values: { ...sc, terms: sc.terms || ["Term 1", "Term 2"] },
    fields: [{ key: "board", label: "Board", placeholder: "CBSE / ICSE / State board" }, { key: "affiliation_no", label: "Affiliation no." }, { key: "school_code", label: "School code" }, { key: "principal", label: "Principal's name" },
      { key: "terms", label: "Exams / terms on the report card", type: "lines", full: true, help: "One per line, in order. For example: Periodic test 1, Half yearly, Periodic test 2, Annual." }],
    onSave: async (v) => { await rpc("sc_settings_save", { p_business: BID(), p: { school: { board: v.board || "", affiliation_no: v.affiliation_no || "", school_code: v.school_code || "", principal: v.principal || "", terms: v.terms?.length ? v.terms : ["Term 1", "Term 2"] } } }); toast("Saved"); A.softRender(); } });
}

/* ---------------------------------------------------------------- Advance fee rewards (the school's loyalty card) */
async function drawAdv() {
  const el = $("#sa-view"); await load();
  if (!S.y) { el.innerHTML = noYear(); return; }
  const st = S.set || {}, tiers = st.adv_tiers || [], credits = feesOk() || A.can("classes") ? await q(sb.from("sc_credits").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(500)) : [];
  const bal = {}; credits.forEach((c) => (bal[c.student_id] = (bal[c.student_id] || 0) + +c.amount));
  const holders = Object.entries(bal).filter(([, v]) => v > 0.004).map(([id, v]) => ({ s: stu(id), v })).filter((x) => x.s).sort((a, b) => b.v - a.v);
  const earned = credits.filter((c) => c.kind === "earn").reduce((a, c) => a + +c.amount, 0), used = -credits.filter((c) => c.kind === "redeem").reduce((a, c) => a + +c.amount, 0);
  el.innerHTML = `<div class="card" style="margin-bottom:14px;display:flex;gap:16px;align-items:center;flex-wrap:wrap;background:linear-gradient(135deg,#16203a,#2b3a66);color:#fff;border:0">
      <div class="grow" style="min-width:240px"><div style="font-size:13px;opacity:.75">Your school's loyalty card</div><b style="font-size:20px">Pay fees in advance, get money back</b>
        <div style="font-size:14px;opacity:.85;margin-top:4px">${tiers.slice(0, 3).map((t) => `${t.months} months ahead → ${+t.pct}% back`).join(" · ")}${tiers.length > 3 ? " · and so on" : ""}. The reward is used automatically on the next fee.</div></div>
      <label class="check" style="color:#fff;margin:0"><input type="checkbox" id="sa-on" ${st.adv_on ? "checked" : ""} ${owner() ? "" : "disabled"}> <b>${st.adv_on ? "On" : "Off"}</b></label></div>
    <div class="grid g3" style="margin-bottom:14px">${A.kpi("Rewards given", inr(earned), `${credits.filter((c) => c.kind === "earn").length} advance payments`)}${A.kpi("Used on fees", inr(used), "taken off next fees")}${A.kpi("Credit waiting", inr(earned - used + credits.filter((c) => c.kind === "adjust").reduce((a, c) => a + +c.amount, 0)), `${holders.length} student${holders.length === 1 ? "" : "s"}`)}</div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
      <div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Reward for each advance</h3>${owner() ? `<button class="btn sm" data-sc="adv-tiers">Edit</button>` : ""}</div>
        <div class="table-wrap" style="margin-top:8px"><table style="min-width:0"><thead><tr><th>Paid ahead</th><th style="text-align:right">Back as credit</th><th style="text-align:right">On ₹10,000</th></tr></thead><tbody>
        ${tiers.map((t) => `<tr><td>${t.months} months</td><td class="num" style="text-align:right"><b>${+t.pct}%</b></td><td class="num" style="text-align:right">${inr(Math.round(100 * +t.pct))}</td></tr>`).join("")}</tbody></table></div>
        <p class="small muted">Only the advance part earns the reward (fees for the coming months), not old dues.</p></div>
      <div class="card"><h3 style="margin-top:0">Take an advance</h3>${feesOk() ? `<div class="fields"><div class="field" style="grid-column:1/-1"><label for="ad-q">Student</label>${studentPick("ad")}</div>
        <div class="field"><label for="ad-m">Months ahead</label><select id="ad-m">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i === 2 ? "selected" : ""}>${i + 1} month${i ? "s" : ""}</option>`).join("")}</select></div>
        <div class="field"><label for="ad-mode">Paid by</label><select id="ad-mode"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option></select></div></div>
        <div id="ad-quote" class="small muted" style="min-height:22px">Choose a student to see the amount and reward.</div><button class="btn primary" data-sc="adv-pay" ${st.adv_on ? "" : "disabled"} style="margin-top:8px">Take advance & give reward</button>${st.adv_on ? "" : `<p class="small muted">Turn the card on first.</p>`}`
        : `<p class="muted">Ask someone with the Fees permission.</p>`}</div>
      <div class="card"><h3 style="margin-top:0">Credit waiting to be used</h3>${holders.length ? `<div class="list">${holders.map((h) => `<div class="item"><div class="grow"><b>${esc(h.s.name)}</b><span class="muted small">${esc(secOf(h.s.id)?.name || "")}</span></div><b>${inr(h.v)}</b>${owner() ? `<button class="btn sm ghost" data-sc="adv-adj" data-id="${h.s.id}">Change</button>` : ""}</div>`).join("")}</div>` : `<p class="muted small">No unused credit.</p>`}</div>
    </div>
    ${credits.length ? `<h3 style="margin:18px 0 8px">History</h3><div class="table-wrap"><table><thead><tr><th>Date</th><th>Student</th><th>What</th><th style="text-align:right">Credit</th></tr></thead><tbody>${credits.slice(0, 100).map((c) => `<tr><td class="small">${fmtDate(c.created_at)}</td><td>${esc(stu(c.student_id)?.name || "")}</td><td class="small">${esc(c.note || c.kind)}</td><td class="num" style="text-align:right;color:${+c.amount > 0 ? "var(--good)" : "var(--ink-2)"}">${+c.amount > 0 ? "+" : ""}${inr(c.amount)}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
  const on = $("#sa-on"); if (on) on.onchange = () => guard(on, async () => { await rpc("sc_settings_save", { p_business: BID(), p: { adv_on: on.checked } }); toast(on.checked ? "Advance fee rewards are on" : "Turned off"); A.softRender(); });
  const quote = async () => { const s = pickedStudent("ad"), box = $("#ad-quote"); if (!box) return; S.advQ = null; if (!s) { box.textContent = "Choose a student to see the amount and reward."; return; }
    try { const r = await rpc("sc_advance_quote", { p_business: BID(), p_student: s.id, p_months: +$("#ad-m").value }); S.advQ = { ...r, s };
      box.innerHTML = +r.advance > 0 ? `Due now <b>${inr(r.due_now)}</b> + next ${r.months} months <b>${inr(r.advance)}</b> = <b style="color:var(--ink)">${inr(r.total)}</b>. Reward: <b style="color:var(--good)">${+r.pct}% = ${inr(r.reward)}</b> credit for the next fee.${+r.credit ? ` (${inr(r.credit)} credit already used in this.)` : ""}`
        : `No fees fall in the next ${r.months} months for ${esc(s.name)}.`; } catch (e) { box.textContent = e.message; } };
  if ($("#ad-q")) { $("#ad-q").onchange = quote; $("#ad-m").onchange = quote; }
}
function tiersForm() {
  const t = S.set?.adv_tiers || [];
  const m = openModal(`<div class="modal-head"><h2>Rewards for paying ahead</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">How much comes back as credit when a parent pays this many months ahead. Paying more months than the last row uses the last row.</p>
    <div class="table-wrap"><table style="min-width:0"><thead><tr><th>Months ahead</th><th>% back</th></tr></thead><tbody id="tr-rows">
    ${Array.from({ length: 12 }, (_, i) => { const x = t.find((r) => +r.months === i + 1); return `<tr><td>${i + 1} month${i ? "s" : ""}</td><td><input type="number" min="0" max="50" step="0.5" data-m="${i + 1}" value="${x ? +x.pct : ""}" placeholder="—" style="width:90px" aria-label="Percent for ${i + 1} months"></td></tr>`; }).join("")}</tbody></table></div>
    <p class="err" id="tr-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tr-save">Save</button></div>`);
  m.querySelector("#tr-save").onclick = (e) => guard(e.target, async () => { const tiers = $$("#tr-rows input", m).filter((i) => i.value !== "").map((i) => ({ months: +i.dataset.m, pct: +i.value }));
    try { await rpc("sc_settings_save", { p_business: BID(), p: { adv_tiers: tiers } }); closeModal(); toast("Rewards saved"); A.softRender(); } catch (x) { m.querySelector("#tr-err").textContent = x.message; } });
}
async function advPay(btn) {
  const qt = S.advQ; if (!qt || !(+qt.advance > 0)) return toast("Choose a student with fees in those months", "error");
  if (!(await confirmBox(`Take ${inr(qt.total)} from ${qt.s.name}?`, `${qt.months} months paid ahead. ${inr(qt.reward)} credit goes on the next fee.`, "Take payment"))) return;
  await guard(btn, async () => { const r = await rpc("sc_advance_pay", { p_business: BID(), p_student: qt.s.id, p_months: qt.months, p_mode: $("#ad-mode").value, p_note: "" });
    toast(`Receipt #${r.receipt_no} · ${inr(r.amount)} · ${inr(r.reward)} credit added`);
    if (qt.s.parent_phone) parentsSheet("Tell the parent", [qt.s], `Dear ${qt.s.parent_name || "parent"}, we received ${inr(r.amount)} for ${first(qt.s.name)} (${qt.months} months in advance, receipt #${r.receipt_no}). Thank you! ${inr(r.reward)} has been added as credit and will be taken off the next fee. Details: ${link(qt.s)}\n– ${biz().name}`);
    S.advQ = null; drawAdv(); });
}
function advAdj(sid) {
  formModal({ title: `Change credit · ${stu(sid)?.name || ""}`, submitLabel: "Save", fields: [{ key: "amount", label: "Add (+) or remove (−) ₹", type: "number", required: true }, { key: "note", label: "Reason", required: true }],
    onSave: async (v) => { await rpc("sc_credit_adjust", { p_business: BID(), p_student: sid, p_amount: +v.amount, p_note: v.note }); toast("Saved"); A.softRender(); } });
}

/* ---------------------------------------------------------------- welcome / setup (school Today page) */
export async function schoolWelcome(el, api) {
  A = A || api; const b = biz(); if (!el || !b) return;
  const hideKey = "bgp_welcome_" + b.id; let hidden = false; try { hidden = localStorage.getItem(hideKey) === "1"; } catch {}
  await load().catch(() => {});
  const [heads, staffN] = await Promise.all([S.y ? q(sb.from("sc_fee_heads").select("id").eq("year_id", S.y.id).limit(1)).catch(() => []) : [], q(sb.from("staff").select("id").eq("business_id", BID()).limit(1)).catch(() => [])]);
  const steps = [["Set the academic year", !!S.y, "#sclasses"], ["Add classes & sections", S.secs.length > 0, "#sclasses"], ["Add the fee structure", heads.length > 0, "#sfeeset"],
    ["Admit students", S.students.length > 0, "#cstudents"], ["Add staff for attendance", staffN.length > 0, "#staff"], ["Add your Google review link", !!b.google_review_link, "#profile"]];
  const done = steps.filter((x) => x[1]).length, trial = b.status === "trial" && b.subscription_ends, ea = b.early_access || [];
  const tiles = [["#sfeeset", "rupee", "Fees & online payment", "Fee structure, late fees, parents pay online"], ["#sadv", "card", "Loyalty: advance fee rewards", "Pay 2+ months ahead, get % back"],
    ["#staff", "clock", "Staff attendance & QR", "Teachers check in with phone + QR"], ...(ea.includes("biometric") ? [["#staff?bio", "shield", "Biometric · Early access", "Connect your fingerprint machine"]] : []),
    ["#feedback", "star", "Review & feedback QR", "More Google reviews from parents"], ["#scert", "users", "Parent app & ID cards", "A link per parent, ID cards with QR"]];
  if (hidden && done === steps.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="welcome card">
    <div class="welcome-top"><div class="grow"><div class="welcome-kicker">${trial ? `Free demo · ${Math.max(0, Math.ceil((new Date(b.subscription_ends) - new Date()) / 864e5))} days left (till ${fmtDate(b.subscription_ends)})` : "Welcome"}</div>
      <h2>Welcome, ${esc(b.name)} 👋</h2><p>Everything your school office needs is switched on. Start with the steps below; we're on WhatsApp if you need help.</p></div>
      <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/918855837148?text=${encodeURIComponent(`Hi Branditude, this is ${b.name}. I need help with the setup.`)}">Help on WhatsApp</a>
      ${done === steps.length ? `<button class="btn ghost sm" data-wel="hide" aria-label="Hide welcome">Hide</button>` : ""}</div>
    <div class="welcome-tiles">${tiles.map(([h, ic, t, d]) => `<a class="welcome-tile" href="${h}">${ico(ic)}<b>${t}${h === "#staff?bio" ? ` <span class="pill warn">Early access</span>` : ""}</b><span>${d}</span></a>`).join("")}</div>
    <div class="welcome-steps"><div class="welcome-bar"><i style="width:${Math.round((100 * done) / steps.length)}%"></i></div><span class="small muted">${done} of ${steps.length} set up</span>
      <ol>${steps.map(([t, ok, h]) => `<li class="${ok ? "ok" : ""}"><a href="${h}">${ok ? "✓" : "○"} ${t}</a></li>`).join("")}</ol></div></div>`;
  el.querySelector("[data-wel=hide]")?.addEventListener("click", () => { try { localStorage.setItem(hideKey, "1"); } catch {} el.innerHTML = ""; });
}

/* ---------------------------------------------------------------- events */
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-sc]"); if (!el || !A) return; const a = el.dataset.sc, id = el.dataset.id;
  if (el.tagName === "A") e.preventDefault();
  try {
    if (a === "year") yearForm(S.years.find((y) => y.id === id));
    if (a === "sec-add") secAdd();
    if (a === "classlist") classList();
    if (a === "sec") await secSheet(id);
    if (a === "sec-edit") { closeModal(); secEdit(id); }
    if (a === "roll-az") await guard(el, async () => { const list = inSec(id).sort((x, y) => x.name.localeCompare(y.name)); for (let i = 0; i < list.length; i++) await q(sb.from("cl_enrolments").update({ roll_no: i + 1 }).eq("id", list[i].eid)); await load(); closeModal(); secSheet(id); toast("Roll numbers set A–Z"); });
    if (a === "sec-wa") { const b = S.secs.find((x) => x.id === id); closeModal(); parentsSheet(`Message ${b.name} parents`, inSec(id), `Dear parent, \n– ${biz().name}`); }
    if (a === "promote") await promote();
    if (a === "fee-run") await guard(el, async () => { const n = await rpc("cl_fees_run", { p_business: BID() }); toast(n ? `${n} fee${n === 1 ? "" : "s"} raised` : "All due fees are already raised"); });
    if (a === "head") headForm(id);
    if (a === "head-del") { const h = S.heads.find((x) => x.id === id); if (await confirmBox(`Delete ${h.name}?`, "Fees already raised stay. No new ones are raised.", "Delete", { danger: true })) { await q(sb.from("sc_fee_heads").delete().eq("id", id)); closeModal(); toast("Deleted"); A.softRender(); } }
    if (a === "con") conForm();
    if (a === "con-del") { await q(sb.from("sc_concessions").delete().eq("id", id)); toast("Removed"); A.softRender(); }
    if (a === "late-save") await guard(el, async () => { await rpc("sc_settings_save", { p_business: BID(), p: { late_fee: +$("#sf-lf").value || 0, late_after: +$("#sf-la").value || 0 } }); toast("Saved"); });
    if (a === "rzp") rzpForm();
    if (a === "rzp-del") { if (await confirmBox("Remove Razorpay keys?", "Parents can't pay online until you add keys again.", "Remove", { danger: true })) { await rpc("fd_keys_save", { p_business: BID(), p_provider: "razorpay", p_key_id: "", p_secret: "", p_extra: "" }); await rpc("sc_settings_save", { p_business: BID(), p: { online_pay: false } }).catch(() => {}); A.softRender(); } }
    if (a === "rc-one") { const s = inSec(S.rSec).find((x) => x.id === id); printHTML(cardHTML(s, S.rCards[id]), `Report card ${s.name}`); }
    if (a === "rc-print") printHTML(inSec(S.rSec).map((s) => cardHTML(s, S.rCards[s.id])).join(""), "Report cards");
    if (a === "post") postForm(id);
    if (a === "post-wa") postWa(S.posts.find((p) => p.id === id));
    if (a === "post-del") { if (await confirmBox("Delete this post?", "Parents won't see it any more.", "Delete", { danger: true })) { await q(sb.from("sc_posts").delete().eq("id", id)); A.softRender(); } }
    if (a === "route") routeForm(id);
    if (a === "bus-add") { closeModal(); busAdd({ route: id }); }
    if (a === "bus-list") busList(id);
    if (a === "bus-off") { await q(sb.from("sc_transport").update({ active: false }).eq("student_id", id)); closeModal(); toast("Removed from the bus"); A.softRender(); }
    if (a === "bus-wa") { const r = S.routes.find((x) => x.id === id); parentsSheet(`Message ${r.name} parents`, S.tr.filter((t) => t.route_id === id).map((t) => stu(t.student_id)).filter(Boolean), `Dear parent, the ${r.name} bus is running about 15 minutes late today.\n– ${biz().name}`); }
    if (a === "cert") certForm(id);
    if (a === "cert-print") printCert(S.certs.find((c) => c.id === id));
    if (a === "idcards") idCards($("#id-sec").value);
    if (a === "school-info") schoolInfo();
    if (a === "adv-tiers") tiersForm();
    if (a === "adv-pay") await advPay(el);
    if (a === "adv-adj") advAdj(id);
  } catch (x) { err(x); }
});

const wrap = (id, fn) => async () => { const v = $("#" + id); if (!v) return; try { await fn(); } catch (e) { v.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
export function registerSchool(api) {
  A = api;
  const view = (id, title, sub) => () => api.head(title, sub) + `<div id="${id}">${spin}</div>`;
  api.VIEWS.sclasses = view("sc-view", "Classes & year", "Academic year, classes, sections, roll numbers and promotion");
  api.after.sclasses = wrap("sc-view", drawClasses);
  api.VIEWS.sfeeset = view("sf-view", "Fee structure", "Fee heads, instalments, concessions, late fee and online payment");
  api.after.sfeeset = wrap("sf-view", drawFeeSet);
  api.VIEWS.sreport = view("sr-view", "Report cards", "Term-wise marks, grades, ranks and remarks");
  api.after.sreport = wrap("sr-view", drawReport);
  api.VIEWS.shw = view("sh-view", "Homework & notices", "Post homework and circulars; parents see them on their link");
  api.after.shw = wrap("sh-view", drawHw);
  api.VIEWS.sbus = view("sb-view", "Transport", "Bus routes, stops, pickup times and fees");
  api.after.sbus = wrap("sb-view", drawBus);
  api.VIEWS.scert = view("st-certs", "Certificates & ID cards", "TC, bonafide and character certificates; student ID cards");
  api.after.scert = wrap("st-certs", drawCert);
  api.VIEWS.sadv = view("sa-view", "Advance fee rewards", "Your school's loyalty card: parents who pay ahead get credit on the next fee");
  api.after.sadv = wrap("sa-view", drawAdv);
}
