// Business portal: coaching & tuition classes (module "classes", business type "Coaching & Education")
//   #cdash Today (dashboard)   #cstudents Students   #cbatches Batches & timetable   #catt Attendance
//   #cfees Fees (due, collected, settings)   #cenq Enquiries   #ctests Tests & marks
// Fees and receipts run in the database (cl_pay, cl_fees_run…); simple records are written straight to the tables (row security checks access).
import { sb, q } from "./sb.js";
import { $, $$, esc, inr, nfmt, toast, copy, openModal, closeModal, confirmBox, formModal, prettyPhone, fmtDate, todayISO, barChart } from "./ui.js";
import { printHTML } from "./staff.js";
import { schoolWelcome } from "./school.js";

let A;
const C = { students: null, batches: null, enrol: null, set: null, sq: "", sstat: "active", sbatch: "", feeTab: "due", attDay: null, attBatch: null, enqF: "open", testBatch: "", fromD: null, toD: null };
const ctx = () => A.ctx();
const BID = () => ctx().BID;
const biz = () => ctx().D.biz;
const rpc = (fn, args) => q(sb.rpc(fn, args));
const feesOk = () => A.can("c_fees");
export const isSchool = () => ["school", "college"].includes(ctx()?.D?.biz?.categories?.slug);
const owner = () => A.can("settings");
const spin = `<div class="loading"><span class="spinner"></span></div>`;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CYCLE = { monthly: "per month", quarterly: "per 3 months", one_time: "one time" };
const SOURCES = [["walk_in", "Walk-in"], ["call", "Phone call"], ["whatsapp", "WhatsApp"], ["instagram", "Instagram"], ["google", "Google"], ["referral", "Referral"], ["school", "School"], ["other", "Other"]];
const ENQ = { new: ["New", "info"], follow_up: ["Follow up", "warn"], demo: ["Demo class", "acc"], joined: ["Joined", "good"], lost: ["Lost", ""] };
const ATT = { P: ["Present", "good"], A: ["Absent", "bad"], L: ["Late", "warn"], E: ["Leave", ""] };
const today = () => todayISO();
const hm = (t) => (t ? String(t).slice(0, 5) : "");
const t12 = (t) => { if (!t) return ""; const [h, m] = String(t).split(":").map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const when = (b) => `${(b.days || []).length === 7 ? "Every day" : (b.days || []).slice().sort().map((d) => DAYS[d]).join(", ")}${b.start_time ? ` · ${t12(b.start_time)}–${t12(b.end_time)}` : ""}`;
const first = (n) => String(n || "").trim().split(" ")[0];
const wa = (phone, text) => `https://wa.me/${String(phone || "").replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
const waBtn = (phone, text, label = "WhatsApp") => (phone ? `<a class="btn sm wa" target="_blank" rel="noopener" href="${esc(wa(phone, text))}">${label}</a>` : "");
const reportLink = (s) => new URL(`p.html?t=${s.token}`, location.href).href;
const err = (e) => toast(e.message || String(e), "error");
async function guard(btn, fn) { if (btn) btn.disabled = true; try { return await fn(); } catch (e) { err(e); } finally { if (btn) btn.disabled = false; } }

async function load(force = false) {
  if (C.students && !force) return;
  const [students, batches, enrol, set] = await Promise.all([
    q(sb.from("cl_students").select("*").eq("business_id", BID()).order("admission_no", { ascending: false }).limit(5000)),
    q(sb.from("cl_batches").select("*").eq("business_id", BID()).order("start_time")),
    q(sb.from("cl_enrolments").select("*").eq("business_id", BID()).limit(10000)),
    feesOk() ? q(sb.from("cl_settings").select("*").eq("business_id", BID()).maybeSingle()).catch(() => null) : null,
  ]);
  const msg = langOn() || ea("marks_student") ? await rpc("cl_msg_prefs", { p_business: BID() }).catch(() => null) : null;
  Object.assign(C, { students, batches, enrol, set, msg });
}
const S = (id) => C.students.find((s) => s.id === id);
const B = (id) => C.batches.find((b) => b.id === id);
const enrolOf = (sid) => C.enrol.filter((e) => e.student_id === sid && e.active);
const studentsOf = (bid) => C.enrol.filter((e) => e.batch_id === bid && e.active).map((e) => S(e.student_id)).filter((s) => s && s.status === "active").sort((a, b) => a.name.localeCompare(b.name));
const todaysBatches = () => { const d = new Date().getDay(); return C.batches.filter((b) => b.active && (b.days || []).includes(d)).sort((a, b) => hm(a.start_time).localeCompare(hm(b.start_time))); };
// Message language and marks to students: only for classes Branditude switches on (early access 'msg_lang' / 'marks_student')
const ea = (k) => (biz()?.early_access || []).includes(k);
const langOn = () => ea("msg_lang"), marksStuOn = () => ea("marks_student") && C.msg?.marks_student !== false;
const L = () => (langOn() && ["hi", "mr"].includes(C.msg?.lang) ? C.msg.lang : "en");
const par = (s) => s.parent_name || { en: "parent", hi: "अभिभावक", mr: "पालक" }[L()];
const absentMsg = (s, b, d) => ({
  en: `Dear ${par(s)}, ${first(s.name)} was absent ${d === today() ? "today" : "on " + fmtDate(d)} for ${b.name} at ${biz().name}. Please let us know if everything is okay.`,
  hi: `नमस्ते ${par(s)} जी, ${first(s.name)} ${d === today() ? "आज" : fmtDate(d) + " को"} ${biz().name} में ${b.name} की क्लास में नहीं आए। कृपया बताएँ कि सब ठीक है।`,
  mr: `नमस्कार ${par(s)}, ${first(s.name)} ${d === today() ? "आज" : fmtDate(d) + " रोजी"} ${biz().name} येथील ${b.name} वर्गाला आले नाहीत. सर्व ठीक आहे ना, कृपया कळवा.` })[L()];
const feeMsg = (s, due) => ({
  en: `Dear ${par(s)}, a gentle reminder from ${biz().name}: ${inr(due)} fees for ${first(s.name)} is pending.${C.set?.upi_id ? ` You can pay by UPI to ${C.set.upi_id}.` : ""} Details: ${reportLink(s)}`,
  hi: `नमस्ते ${par(s)} जी, ${biz().name} की ओर से याद दिला रहे हैं: ${first(s.name)} की ${inr(due)} फीस बाकी है।${C.set?.upi_id ? ` आप UPI से ${C.set.upi_id} पर भुगतान कर सकते हैं।` : ""} पूरी जानकारी: ${reportLink(s)}`,
  mr: `नमस्कार ${par(s)}, ${biz().name} कडून आठवण: ${first(s.name)} यांची ${inr(due)} फी बाकी आहे.${C.set?.upi_id ? ` आपण UPI ने ${C.set.upi_id} वर भरू शकता.` : ""} संपूर्ण माहिती: ${reportLink(s)}` })[L()];
const greet = (s) => ({ en: `Dear ${par(s)}, `, hi: `नमस्ते ${par(s)} जी, `, mr: `नमस्कार ${par(s)}, ` })[L()];
const reportMsg = (s) => ({
  en: `Dear ${par(s)}, here is ${first(s.name)}'s attendance, fees and test results from ${biz().name}: ${reportLink(s)}`,
  hi: `नमस्ते ${par(s)} जी, ${biz().name} से ${first(s.name)} की हाज़िरी, फीस और टेस्ट के नतीजे यहाँ देखें: ${reportLink(s)}`,
  mr: `नमस्कार ${par(s)}, ${biz().name} कडून ${first(s.name)} यांची हजेरी, फी आणि चाचणी निकाल येथे पाहा: ${reportLink(s)}` })[L()];
const receiptMsg = (s, r) => ({
  en: `Dear ${par(s)}, we have received ${inr(r.amount)} for ${first(s.name)} at ${biz().name}. Receipt #${r.receipt_no}.${+r.still_due > 0 ? ` Still due: ${inr(r.still_due)}.` : " All fees are paid. Thank you!"} ${reportLink(s)}`,
  hi: `नमस्ते ${par(s)} जी, ${biz().name} में ${first(s.name)} के लिए ${inr(r.amount)} मिल गए हैं। रसीद #${r.receipt_no}।${+r.still_due > 0 ? ` अभी बाकी: ${inr(r.still_due)}।` : " पूरी फीस जमा हो गई है। धन्यवाद!"} ${reportLink(s)}`,
  mr: `नमस्कार ${par(s)}, ${biz().name} येथे ${first(s.name)} यांच्यासाठी ${inr(r.amount)} मिळाले. पावती #${r.receipt_no}.${+r.still_due > 0 ? ` अजून बाकी: ${inr(r.still_due)}.` : " संपूर्ण फी भरली आहे. धन्यवाद!"} ${reportLink(s)}` })[L()];
// k = { m, max, test, rank, of, avg } ; rank/of/avg only when more than one student scored
const marksMsg = (s, k, toStudent = false) => { const rk = k.of > 1;
  if (toStudent) return ({
    en: `Hi ${first(s.name)}, you scored ${k.m}/${k.max} in ${k.test}${rk ? ` (rank ${k.rank} of ${k.of}, class average ${k.avg})` : ""}. Full report: ${reportLink(s)} – ${biz().name}`,
    hi: `नमस्ते ${first(s.name)}, ${k.test} में तुम्हें ${k.m}/${k.max} अंक मिले${rk ? ` (${k.of} में से रैंक ${k.rank}, क्लास औसत ${k.avg})` : ""}। पूरी रिपोर्ट: ${reportLink(s)} – ${biz().name}`,
    mr: `नमस्कार ${first(s.name)}, ${k.test} मध्ये तुला ${k.m}/${k.max} गुण मिळाले${rk ? ` (${k.of} पैकी क्रमांक ${k.rank}, वर्गाची सरासरी ${k.avg})` : ""}. संपूर्ण अहवाल: ${reportLink(s)} – ${biz().name}` })[L()];
  return ({
    en: `Dear ${par(s)}, ${first(s.name)} scored ${k.m}/${k.max} in ${k.test}${rk ? ` (rank ${k.rank} of ${k.of}, class average ${k.avg})` : ""}. Full report: ${reportLink(s)} – ${biz().name}`,
    hi: `नमस्ते ${par(s)} जी, ${first(s.name)} को ${k.test} में ${k.m}/${k.max} अंक मिले${rk ? ` (${k.of} में से रैंक ${k.rank}, क्लास औसत ${k.avg})` : ""}। पूरी रिपोर्ट: ${reportLink(s)} – ${biz().name}`,
    mr: `नमस्कार ${par(s)}, ${first(s.name)} यांना ${k.test} मध्ये ${k.m}/${k.max} गुण मिळाले${rk ? ` (${k.of} पैकी क्रमांक ${k.rank}, वर्गाची सरासरी ${k.avg})` : ""}. संपूर्ण अहवाल: ${reportLink(s)} – ${biz().name}` })[L()]; };

/* ---------------------------------------------------------------- Today (dashboard) */
async function drawDash() {
  const el = $("#cd-view"); await load(true);
  const [d, enq, att] = await Promise.all([rpc("cl_dashboard", { p_business: BID() }),
    q(sb.from("cl_enquiries").select("*").eq("business_id", BID()).in("status", ["new", "follow_up", "demo"]).order("next_follow").limit(200)),
    q(sb.from("cl_attendance").select("batch_id,status").eq("business_id", BID()).eq("day", today()))]);
  const tb = todaysBatches(), marked = new Set(att.map((a) => a.batch_id));
  const dueEnq = enq.filter((e) => (e.next_follow || e.demo_date || e.created_at.slice(0, 10)) <= today());
  let overdue = [];
  if (feesOk()) { const f = await q(sb.from("cl_fees").select("student_id,amount,discount,paid,due_date").eq("business_id", BID()).in("status", ["due", "partial"]).lt("due_date", today()).limit(5000));
    const by = {}; f.forEach((x) => { const r = (by[x.student_id] = by[x.student_id] || { due: 0, since: x.due_date }); r.due += +x.amount - +x.discount - +x.paid; if (x.due_date < r.since) r.since = x.due_date; });
    overdue = Object.entries(by).map(([id, r]) => ({ s: S(id), ...r })).filter((x) => x.s).sort((a, b) => b.due - a.due); }
  const wel = isSchool() ? `<div id="sc-welcome"></div>` : "";
  if (isSchool() && !C.students.length) { el.innerHTML = wel; schoolWelcome($("#sc-welcome"), A); return; }
  if (!C.students.length && !C.batches.length) {
    el.innerHTML = `<div class="card" style="padding:28px"><h2 style="margin-top:0">Set up your classes in 3 steps</h2><ol style="line-height:2;padding-left:20px;margin:0 0 16px">
      <li><b>Add your batches</b>: name, days, time and monthly fee</li><li><b>Add students</b> with the parent's WhatsApp number and their batches</li><li>Every month fees are raised on the due day. Take fees, mark attendance, and parents get reminders in one tap.</li></ol>
      <div class="row" style="gap:8px"><a class="btn primary" href="#cbatches">Add a batch</a><a class="btn" href="#cstudents">Add students</a></div></div>`;
    return;
  }
  const kpis = [A.kpi("Students", nfmt(d.students), d.new_this_month ? `${d.new_this_month} joined this month` : `${d.batches} batches`),
    A.kpi("Attendance · 7 days", d.att_7d == null ? "—" : d.att_7d + "%", d.absent_today.length ? `${d.absent_today.length} absent today` : "no absences today"),
    feesOk() ? A.kpi("Collected this month", inr(d.collected_month), `${inr(d.collected_today)} today`) : A.kpi("Enquiries this month", nfmt(d.enq_month), `${d.joined_month} joined`),
    feesOk() ? A.kpi("Fees overdue", inr(d.overdue_total), d.overdue_students ? `${d.overdue_students} student${d.overdue_students === 1 ? "" : "s"} · ${inr(d.due_total)} due in all` : "everyone has paid") : A.kpi("Follow-ups due", nfmt(d.enq_due), `${d.enq_open} open enquiries`)];
  el.innerHTML = wel + `<div class="grid g4" style="margin-bottom:16px">${kpis.join("")}</div>
    <div class="grid g2">
      <div class="card"><div class="card-head"><h2>Today's classes</h2><a class="btn sm" href="#cbatches">Timetable</a></div>
        ${tb.length ? `<div class="list">${tb.map((b) => { const n = studentsOf(b.id).length; return `<div class="item"><div class="grow"><b>${esc(b.name)}</b><span class="muted small">${b.start_time ? t12(b.start_time) + " – " + t12(b.end_time) : "No time set"}${b.teacher ? " · " + esc(b.teacher) : ""}${b.room ? " · " + esc(b.room) : ""} · ${n} student${n === 1 ? "" : "s"}</span></div>
          ${marked.has(b.id) ? `<span class="pill good">✓ Marked</span><button class="btn sm ghost" data-cl="att-go" data-id="${b.id}">Edit</button>` : `<button class="btn sm primary" data-cl="att-go" data-id="${b.id}">Mark attendance</button>`}</div>`; }).join("")}</div>` : `<div class="empty">No classes today.</div>`}</div>
      <div class="card"><div class="card-head"><h2>Absent today</h2></div>
        ${d.absent_today.length ? `<div class="list">${d.absent_today.map((x) => { const s = S(x.student_id); return `<div class="item"><div class="grow"><b>${esc(x.name)}</b><span class="muted small">${esc(x.batch)}</span></div>${s ? waBtn(s.parent_phone, absentMsg(s, { name: x.batch }, today()), "Tell parent") : ""}</div>`; }).join("")}</div>` : `<div class="empty">No one marked absent today.</div>`}</div>
    </div>
    <div class="grid g2" style="margin-top:16px">
      ${feesOk() ? `<div class="card"><div class="card-head"><h2>Fees overdue</h2><a class="btn sm" href="#cfees">All fees</a></div>
        ${overdue.length ? `<div class="list">${overdue.slice(0, 8).map((x) => `<div class="item"><div class="grow"><b>${esc(x.s.name)}</b><span class="muted small">${esc(x.s.grade)} · due since ${fmtDate(x.since)}</span></div><b class="num">${inr(x.due)}</b>
          ${waBtn(x.s.parent_phone, feeMsg(x.s, x.due), "Remind")}<button class="btn sm" data-cl="pay" data-id="${x.s.id}">Take fee</button></div>`).join("")}</div>` : `<div class="empty">No overdue fees. 🎉</div>`}</div>` : ""}
      <div class="card"><div class="card-head"><h2>Enquiries to follow up</h2><a class="btn sm" href="#cenq">All enquiries</a></div>
        ${dueEnq.length ? `<div class="list">${dueEnq.slice(0, 8).map((e) => `<div class="item"><div class="grow"><b>${esc(e.name)}</b><span class="muted small">${esc([e.grade, e.interest].filter(Boolean).join(" · "))} · <span class="pill ${ENQ[e.status][1]}">${ENQ[e.status][0]}</span>${e.demo_date ? " · demo " + fmtDate(e.demo_date) : ""}</span></div>
          ${waBtn(e.phone, `Hi ${first(e.parent_name || e.name)}, this is ${biz().name}. Thank you for your enquiry${e.interest ? " about " + e.interest : ""}. Would you like to book a free demo class this week?`)}<button class="btn sm" data-cl="enq-edit" data-id="${e.id}">Update</button></div>`).join("")}</div>` : `<div class="empty">No follow-ups due today.</div>`}</div>
      ${d.birthdays.length || d.tests_upcoming.length ? `<div class="card"><div class="card-head"><h2>Coming up</h2></div><div class="list">
        ${d.birthdays.map((x) => `<div class="item"><div class="grow"><b>🎂 ${esc(x.name)}</b><span class="muted small">Birthday today${x.age ? ` · turns ${x.age}` : ""}</span></div>${waBtn(x.parent_phone, `Happy birthday to ${first(x.name)} from all of us at ${biz().name}! 🎉`, "Wish")}</div>`).join("")}
        ${d.tests_upcoming.map((t) => `<div class="item"><div class="grow"><b>📝 ${esc(t.name)}</b><span class="muted small">${esc(t.batch)} · ${fmtDate(t.date)}</span></div><a class="btn sm" href="#ctests">Marks</a></div>`).join("")}</div></div>` : ""}
      ${feesOk() && (d.by_month || []).length ? `<div class="card"><div class="card-head"><h2>Fees collected</h2><span class="muted small">last 6 months</span></div>${barChart(d.by_month, { label: (p) => new Date(p.m + "-01").toLocaleDateString("en-IN", { month: "short" }), value: (p) => +p.amt })}</div>` : ""}
    </div>`;
  if (isSchool()) schoolWelcome($("#sc-welcome"), A);
}

/* ---------------------------------------------------------------- Students */
async function drawStudents() {
  const el = $("#cs-view"); await load(true);
  const due = {};
  if (feesOk()) { const f = await q(sb.from("cl_fees").select("student_id,amount,discount,paid,due_date").eq("business_id", BID()).in("status", ["due", "partial"]).limit(10000));
    f.forEach((x) => { const r = (due[x.student_id] = due[x.student_id] || { due: 0, over: 0 }); const v = +x.amount - +x.discount - +x.paid; r.due += v; if (x.due_date < today()) r.over += v; }); }
  const term = C.sq.trim().toLowerCase(), digits = term.replace(/\D/g, "");
  const list = C.students.filter((s) => (C.sstat === "all" || s.status === C.sstat) && (!C.sbatch || enrolOf(s.id).some((e) => e.batch_id === C.sbatch))
    && (!term || s.name.toLowerCase().includes(term) || s.grade.toLowerCase().includes(term) || String(s.admission_no) === term || (digits.length >= 3 && (s.parent_phone.includes(digits) || s.phone.includes(digits)))));
  el.innerHTML = `<div class="cust-bar"><input id="cs-q" type="search" placeholder="Search name, class, admission no. or phone" value="${esc(C.sq)}" aria-label="Search students">
      <select id="cs-stat" style="width:auto" aria-label="Status">${[["active", "Active"], ["paused", "On break"], ["left", "Left"], ["all", "All"]].map(([v, l]) => `<option value="${v}" ${C.sstat === v ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select id="cs-batch" style="width:auto" aria-label="Batch"><option value="">All batches</option>${C.batches.map((b) => `<option value="${b.id}" ${C.sbatch === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>
      ${A.can("classes") ? `<button class="btn primary" data-cl="stu-new">+ Add student</button>` : ""}</div>
    <p class="muted small" style="margin:0 0 10px">${list.length} student${list.length === 1 ? "" : "s"}</p>
    <div class="table-wrap"><table><thead><tr><th>Student</th><th>Batches</th><th>Parent</th>${feesOk() ? `<th style="text-align:right">Fees due</th>` : ""}<th></th></tr></thead><tbody>
    ${list.length ? list.slice(0, 500).map((s) => { const bs = enrolOf(s.id).map((e) => B(e.batch_id)?.name).filter(Boolean), dd = due[s.id];
      return `<tr><td><button class="who link-like" data-cl="stu-open" data-id="${s.id}"><b>${esc(s.name)}</b><span class="num">#${s.admission_no}${s.grade ? " · " + esc(s.grade) : ""}</span></button>${s.status !== "active" ? ` <span class="pill">${s.status === "left" ? "Left" : "On break"}</span>` : ""}</td>
        <td class="small">${bs.length ? esc(bs.join(", ")) : '<span class="muted">No batch</span>'}</td><td class="small">${esc(s.parent_name || "")}${s.parent_phone ? `<br><span class="num muted">${esc(prettyPhone(s.parent_phone))}</span>` : ""}</td>
        ${feesOk() ? `<td style="text-align:right" class="num">${dd?.due > 0 ? `<b class="${dd.over > 0 ? "bad" : ""}">${inr(dd.due)}</b>${dd.over > 0 ? `<br><span class="small bad">${inr(dd.over)} overdue</span>` : ""}` : '<span class="muted">—</span>'}</td>` : ""}
        <td><div class="row" style="justify-content:flex-end;flex-wrap:nowrap;gap:6px">${feesOk() && dd?.due > 0 ? `<button class="btn sm primary" data-cl="pay" data-id="${s.id}">Take fee</button>` : ""}${waBtn(s.parent_phone, greet(s), "WhatsApp")}</div></td></tr>`; }).join("")
      : `<tr><td colspan="5"><div class="empty">${C.students.length ? "No student matches." : "No students yet. Add your first student."}</div></td></tr>`}</tbody></table></div>`;
  const qi = $("#cs-q"); qi.oninput = () => { C.sq = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { drawStudents().then(() => { const n = $("#cs-q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
  $("#cs-stat").onchange = (e) => { C.sstat = e.target.value; drawStudents(); };
  $("#cs-batch").onchange = (e) => { C.sbatch = e.target.value; drawStudents(); };
}
function studentForm(s = null, pre = {}) {
  const cur = s ? enrolOf(s.id) : [];
  const v = s || { status: "active", joined: today(), ...pre };
  const bopts = C.batches.filter((b) => b.active || cur.some((e) => e.batch_id === b.id));
  const m = openModal(`<div class="modal-head"><h2>${s ? "Edit student" : "New admission"}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="st-f"><div class="fields">
      <div class="field"><label for="st-name">Student's name</label><input id="st-name" required maxlength="100" value="${esc(v.name || "")}"></div>
      <div class="field"><label for="st-grade">Class / course</label><input id="st-grade" maxlength="60" value="${esc(v.grade || "")}" placeholder="e.g. Class 10, JEE 2027"></div>
      <div class="field"><label for="st-pname">Parent's name</label><input id="st-pname" maxlength="100" value="${esc(v.parent_name || "")}"></div>
      <div class="field"><label for="st-pphone">Parent's WhatsApp</label><input id="st-pphone" type="tel" inputmode="tel" required value="${esc(v.parent_phone ? prettyPhone(v.parent_phone) : "")}" placeholder="98765 43210"></div>
      <div class="field"><label for="st-phone">Student's mobile <span class="muted">(optional)</span></label><input id="st-phone" type="tel" inputmode="tel" value="${esc(v.phone ? prettyPhone(v.phone) : "")}"></div>
      <div class="field"><label for="st-school">School <span class="muted">(optional)</span></label><input id="st-school" maxlength="100" value="${esc(v.school || "")}"></div>
      <div class="field"><label for="st-dob">Date of birth <span class="muted">(optional)</span></label><input id="st-dob" type="date" value="${esc(v.dob || "")}"></div>
      <div class="field"><label for="st-joined">Joined on</label><input id="st-joined" type="date" value="${esc(v.joined || today())}"></div>
      ${s ? `<div class="field"><label for="st-status">Status</label><select id="st-status">${[["active", "Active"], ["paused", "On break (no new fees)"], ["left", "Left"]].map(([k, l]) => `<option value="${k}" ${v.status === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>` : ""}
      ${isSchool() ? `<div class="field"><label for="st-father">Father's name</label><input id="st-father" maxlength="100" value="${esc(v.father_name || "")}"></div>
      <div class="field"><label for="st-mother">Mother's name</label><input id="st-mother" maxlength="100" value="${esc(v.mother_name || "")}"></div>
      <div class="field"><label for="st-gender">Gender</label><select id="st-gender">${[["", "—"], ["F", "Girl"], ["M", "Boy"], ["O", "Other"]].map(([k, l]) => `<option value="${k}" ${v.gender === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="field"><label for="st-blood">Blood group</label><select id="st-blood">${["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((k) => `<option value="${k}" ${v.blood_group === k ? "selected" : ""}>${k || "—"}</option>`).join("")}</select></div>
      <div class="field" style="grid-column:1/-1"><label for="st-photo">Photo link <span class="muted">(optional, for the ID card)</span></label><input id="st-photo" type="url" maxlength="500" value="${esc(v.photo_url || "")}" placeholder="https://…"></div>` : ""}
      <div class="field" style="grid-column:1/-1"><label for="st-addr">Address <span class="muted">(optional)</span></label><input id="st-addr" maxlength="300" value="${esc(v.address || "")}"></div>
      <div class="field" style="grid-column:1/-1"><label>${isSchool() ? "Class & section" : `Batches${feesOk() ? " and fee" : ""}`}</label>
        ${bopts.length ? `<div class="list" id="st-batches">${bopts.map((b) => { const e = cur.find((x) => x.batch_id === b.id); return `<div class="item" style="padding:8px 10px"><label class="check grow" style="margin:0"><input type="checkbox" value="${b.id}" ${e || (pre.batch_id === b.id) ? "checked" : ""}> <span><b>${esc(b.name)}</b> <span class="muted small">${esc(when(b))}</span></span></label>
          ${feesOk() && !isSchool() ? `<span class="small muted">₹</span><input class="st-fee" data-b="${b.id}" type="number" min="0" step="1" style="width:100px" value="${e ? +e.fee_amount : +b.fee_amount}" aria-label="Fee for ${esc(b.name)}"><span class="small muted" style="white-space:nowrap">${CYCLE[b.fee_cycle]}</span>` : ""}</div>`; }).join("")}</div>
          <span class="muted small">${isSchool() ? "Fees come from the fee structure (Fee structure page)." : ""}</span><span class="muted small" ${isSchool() ? "hidden" : ""}>Change the amount for a concession. ${s ? "Changes apply to fees raised from now on." : "This month's fee is raised as soon as you save."}</span>` : `<p class="muted small">${isSchool() ? `No sections yet. <a href="#sclasses">Add classes & sections</a> first` : `No batches yet. <a href="#cbatches">Add a batch</a> first`}, or save and add batches later.</p>`}</div>
      <div class="field" style="grid-column:1/-1"><label for="st-notes">Notes <span class="muted">(optional)</span></label><input id="st-notes" maxlength="500" value="${esc(v.notes || "")}"></div>
    </div><p class="err" id="st-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${s ? "Save" : "Add student"}</button></div></form>`, { wide: true });
  const g = (i) => m.querySelector(i);
  g("#st-f").onsubmit = async (e) => { e.preventDefault(); const btn = g("button.primary"); btn.disabled = true;
    try {
      const ph = g("#st-pphone").value.replace(/\D/g, ""); if (ph.length < 10) throw new Error("Enter the parent's 10-digit WhatsApp number");
      const row = { name: g("#st-name").value.trim(), grade: g("#st-grade").value.trim(), parent_name: g("#st-pname").value.trim(), parent_phone: ph, phone: g("#st-phone").value.replace(/\D/g, ""),
        school: g("#st-school").value.trim(), dob: g("#st-dob").value || null, joined: g("#st-joined").value || today(), address: g("#st-addr").value.trim(), notes: g("#st-notes").value.trim(),
        ...(s ? { status: g("#st-status").value } : {}),
        ...(isSchool() ? { father_name: g("#st-father").value.trim(), mother_name: g("#st-mother").value.trim(), gender: g("#st-gender").value, blood_group: g("#st-blood").value, photo_url: g("#st-photo").value.trim() } : {}) };
      let sid = s?.id;
      if (s) await q(sb.from("cl_students").update(row).eq("id", s.id));
      else sid = (await q(sb.from("cl_students").insert({ business_id: BID(), ...row }).select("id").single())).id;
      const want = $$("#st-batches input[type=checkbox]", m).filter((x) => x.checked).map((x) => x.value);
      for (const bid of want) { const fee = feesOk() && !isSchool() ? +(m.querySelector(`.st-fee[data-b="${bid}"]`)?.value || 0) : null, ex = C.enrol.find((x) => x.student_id === sid && x.batch_id === bid);
        if (ex) await q(sb.from("cl_enrolments").update({ active: true, ends: null, ...(fee != null ? { fee_amount: fee } : {}) }).eq("id", ex.id));
        else await q(sb.from("cl_enrolments").insert({ business_id: BID(), student_id: sid, batch_id: bid, starts: row.joined > today() ? row.joined : (s ? today() : row.joined), ...(fee != null ? { fee_amount: fee } : {}) })); }
      for (const ex of cur.filter((x) => !want.includes(x.batch_id))) await q(sb.from("cl_enrolments").update({ active: false, ends: today() }).eq("id", ex.id));
      await rpc("cl_fees_run", { p_business: BID() }).catch(() => {});
      if (pre.enquiry_id) await q(sb.from("cl_enquiries").update({ status: "joined", student_id: sid, updated_at: new Date().toISOString() }).eq("id", pre.enquiry_id));
      closeModal(); toast(s ? "Saved" : `${row.name} added`); await load(true); A.softRender();
      if (!s) studentSheet(sid);
    } catch (x) { g("#st-err").textContent = x.message; btn.disabled = false; } };
}
async function studentSheet(id) {
  await load(); const s = S(id); if (!s) return;
  const [fees, pays, att, marks] = await Promise.all([
    feesOk() ? q(sb.from("cl_fees").select("*").eq("student_id", id).order("due_date", { ascending: false }).limit(60)) : [],
    feesOk() ? q(sb.from("cl_payments").select("*").eq("student_id", id).order("created_at", { ascending: false }).limit(30)) : [],
    q(sb.from("cl_attendance").select("day,status,batch_id").eq("student_id", id).gte("day", new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10)).order("day", { ascending: false })),
    q(sb.from("cl_marks").select("marks,absent,remark,test_id,cl_tests(name,test_date,max_marks)").eq("student_id", id).limit(40)).catch(() => [])]);
  const open = fees.filter((f) => ["due", "partial"].includes(f.status)), dueAmt = open.reduce((a, f) => a + +f.amount - +f.discount - +f.paid, 0);
  const pres = att.filter((a) => ["P", "L"].includes(a.status)).length, counted = att.filter((a) => a.status !== "E").length;
  openModal(`<div class="modal-head"><h2>${esc(s.name)} <span class="muted small num">#${s.admission_no}</span></h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">${esc([s.grade, s.school].filter(Boolean).join(" · "))}${s.status !== "active" ? ` · <span class="pill">${s.status === "left" ? "Left" : "On break"}</span>` : ""}<br>Parent: ${esc(s.parent_name || "—")} ${s.parent_phone ? `· <span class="num">${esc(prettyPhone(s.parent_phone))}</span>` : ""} · joined ${fmtDate(s.joined)}</p>
    <div class="grid g3" style="margin:12px 0">${A.kpi("Attendance · 90 days", counted ? Math.round((100 * pres) / counted) + "%" : "—", `${att.filter((a) => a.status === "A").length} absent`)}
      ${feesOk() ? A.kpi("Fees due", inr(dueAmt), open.length ? `${open.length} fee${open.length === 1 ? "" : "s"}` : "all paid") : ""}${A.kpi("Batches", nfmt(enrolOf(id).length), enrolOf(id).map((e) => B(e.batch_id)?.name).filter(Boolean).join(", ") || "none")}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap">${feesOk() && dueAmt > 0 ? `<button class="btn primary" data-cl="pay" data-id="${id}">Take fee</button>` : ""}${feesOk() ? `<button class="btn" data-cl="fee-add" data-id="${id}">+ Extra fee</button>` : ""}
      ${waBtn(s.parent_phone, reportMsg(s), "Send report card")}
      <button class="btn" data-cl="copy-link" data-id="${id}">Copy parent link</button>${A.can("classes") ? `<button class="btn ghost" data-cl="stu-edit" data-id="${id}">Edit</button>` : ""}</div>
    ${feesOk() ? `<h3 style="margin:18px 0 6px">Fees</h3>${fees.length ? `<div class="table-wrap"><table style="min-width:0"><thead><tr><th>Fee</th><th>Due</th><th style="text-align:right">Amount</th><th style="text-align:right">Paid</th><th></th></tr></thead><tbody>
      ${fees.map((f) => `<tr><td>${esc(f.title)}</td><td class="small ${["due", "partial"].includes(f.status) && f.due_date < today() ? "bad" : "muted"}">${fmtDate(f.due_date)}</td><td class="num" style="text-align:right">${inr(+f.amount - +f.discount)}${+f.discount ? `<br><span class="small muted">${inr(f.discount)} off</span>` : ""}</td>
        <td class="num" style="text-align:right">${inr(f.paid)}</td><td style="text-align:right">${f.status === "paid" ? '<span class="pill good">Paid</span>' : f.status === "waived" ? '<span class="pill">Waived</span>' : `<button class="btn sm ghost" data-cl="fee-adj" data-id="${f.id}">Discount</button>`}</td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">No fees yet.</p>`}
      ${pays.length ? `<h3 style="margin:18px 0 6px">Receipts</h3><div class="list">${pays.map((p) => `<div class="item"><div class="grow"><b>Receipt #${p.receipt_no}</b><span class="muted small">${fmtDate(p.paid_on)} · ${p.mode.toUpperCase()}${p.note ? " · " + esc(p.note) : ""}</span></div><b class="num">${inr(p.amount)}</b><button class="btn sm ghost" data-cl="rcpt" data-id="${p.id}">Print</button></div>`).join("")}</div>` : ""}` : ""}
    ${marks.length ? `<h3 style="margin:18px 0 6px">Test results</h3><div class="list">${marks.filter((x) => x.cl_tests).sort((a, b) => b.cl_tests.test_date.localeCompare(a.cl_tests.test_date)).map((x) => `<div class="item"><div class="grow"><b>${esc(x.cl_tests.name)}</b><span class="muted small">${fmtDate(x.cl_tests.test_date)}${x.remark ? " · " + esc(x.remark) : ""}</span></div><b class="num">${x.absent ? "Absent" : `${+x.marks}/${+x.cl_tests.max_marks}`}</b></div>`).join("")}</div>` : ""}
    ${att.length ? `<h3 style="margin:18px 0 6px">Recent attendance</h3><div class="row" style="gap:4px;flex-wrap:wrap">${att.slice(0, 40).map((a) => `<span class="pill ${ATT[a.status][1]}" title="${fmtDate(a.day)} · ${esc(B(a.batch_id)?.name || "")}">${new Date(a.day).getDate()} ${a.status}</span>`).join("")}</div>` : ""}`, { wide: true });
}

/* ---------------------------------------------------------------- fees: take a payment, extra fee, discount, receipt */
async function payForm(sid) {
  await load(); const s = S(sid);
  const fees = await q(sb.from("cl_fees").select("*").eq("student_id", sid).in("status", ["due", "partial"]).order("due_date"));
  const left = (f) => +f.amount - +f.discount - +f.paid, total = fees.reduce((a, f) => a + left(f), 0);
  if (!fees.length) { toast(`${s.name} has nothing due`); return; }
  const m = openModal(`<div class="modal-head"><h2>Take fee · ${esc(s.name)}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="py-f"><div class="list" id="py-fees">${fees.map((f) => `<label class="item check" style="margin:0;cursor:pointer"><input type="checkbox" value="${f.id}" data-left="${left(f)}" checked style="width:auto"> <div class="grow"><b>${esc(f.title)}</b><span class="muted small">due ${fmtDate(f.due_date)}${+f.paid ? ` · ${inr(f.paid)} paid` : ""}</span></div><b class="num">${inr(left(f))}</b></label>`).join("")}</div>
    <div class="fields" style="margin-top:12px">
      <div class="field"><label for="py-amt">Amount received ₹</label><input id="py-amt" type="number" min="1" step="1" required value="${total}" inputmode="decimal"></div>
      <div class="field"><label>Paid by</label><div class="chips" id="py-mode">${[["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank", "Bank transfer"]].map(([k, l], i) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div></div>
      <div class="field"><label for="py-date">Date</label><input id="py-date" type="date" max="${today()}" value="${today()}"></div>
      <div class="field"><label for="py-note">Note <span class="muted">(optional)</span></label><input id="py-note" maxlength="200" placeholder="e.g. UPI ref 1234"></div>
    </div><p class="small muted" id="py-hint" style="margin-top:8px"></p><p class="err" id="py-err"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save & get receipt</button></div></form>`);
  const g = (i) => m.querySelector(i), sel = () => $$("#py-fees input:checked", m);
  const hint = () => { const t = sel().reduce((a, x) => a + +x.dataset.left, 0), a = +g("#py-amt").value || 0; g("#py-hint").textContent = a < t ? `Part payment: ${inr(t - a)} stays due (oldest fee is paid first).` : ""; };
  $$("#py-fees input", m).forEach((x) => (x.onchange = () => { g("#py-amt").value = sel().reduce((a, y) => a + +y.dataset.left, 0); hint(); }));
  g("#py-amt").oninput = hint;
  $$("#py-mode .chip", m).forEach((c) => (c.onclick = () => $$("#py-mode .chip", m).forEach((x) => x.setAttribute("aria-pressed", x === c))));
  g("#py-f").onsubmit = async (e) => { e.preventDefault(); const btn = g("button.primary"); btn.disabled = true;
    try { const r = await rpc("cl_pay", { p_business: BID(), p_student: sid, p_amount: +g("#py-amt").value, p_mode: $('#py-mode .chip[aria-pressed="true"]', m).dataset.v,
        p_fees: sel().map((x) => x.value), p_note: g("#py-note").value, p_date: g("#py-date").value });
      closeModal(); receiptDone(s, r); A.softRender();
    } catch (x) { g("#py-err").textContent = x.message; btn.disabled = false; } };
}
function receiptDone(s, r) {
  const msg = receiptMsg(s, r);
  openModal(`<div class="modal-head"><h2>✓ ${inr(r.amount)} received</h2><button class="btn ghost" data-close>Close</button></div>
    <p>Receipt <b>#${r.receipt_no}</b> for <b>${esc(s.name)}</b>.${+r.still_due > 0 ? ` Still due: <b>${inr(r.still_due)}</b>.` : " All fees are paid."}</p>
    <div class="modal-foot" style="justify-content:flex-start">${waBtn(s.parent_phone, msg, "Send receipt on WhatsApp")}<button class="btn" data-cl="rcpt" data-id="${r.id}">Print receipt</button></div>`);
}
async function printReceipt(pid) {
  const p = await q(sb.from("cl_payments").select("*").eq("id", pid).single()); await load(); const s = S(p.student_id), b = biz();
  printHTML(`<div style="max-width:520px;margin:0 auto;font-family:system-ui,sans-serif">
    <h2 style="margin:0">${esc(b.name)}</h2><p style="margin:2px 0 14px;color:#555">${esc([b.address, b.city, b.phone].filter(Boolean).join(" · "))}</p>
    <h3 style="margin:0 0 8px">Fee receipt #${p.receipt_no}</h3>
    <p>Date: <b>${fmtDate(p.paid_on)}</b><br>Student: <b>${esc(s?.name || "")}</b> (Adm. #${s?.admission_no || ""}${s?.grade ? ", " + esc(s.grade) : ""})<br>Parent: ${esc(s?.parent_name || "")}</p>
    <table><thead><tr><th style="text-align:left">For</th><th style="text-align:right">Amount</th></tr></thead><tbody>${(p.allocations || []).map((a) => `<tr><td>${esc(a.title || "Fee")}</td><td style="text-align:right">${inr(a.amount)}</td></tr>`).join("")}
    <tr><td><b>Total received (${p.mode.toUpperCase()})</b></td><td style="text-align:right"><b>${inr(p.amount)}</b></td></tr></tbody></table>
    ${p.note ? `<p>Note: ${esc(p.note)}</p>` : ""}${C.set?.receipt_note ? `<p style="color:#555">${esc(C.set.receipt_note)}</p>` : ""}<p style="margin-top:40px;text-align:right">Signature</p></div>`, `Receipt ${p.receipt_no}`);
}
function feeAdd(sid) {
  formModal({ title: `Extra fee · ${S(sid)?.name || ""}`, submitLabel: "Add fee", values: { due_date: today() },
    fields: [{ key: "title", label: "For", required: true, placeholder: "Admission fee, books, exam fee, late fee…" }, { key: "amount", label: "Amount ₹", type: "number", required: true, min: 1 }, { key: "due_date", label: "Due on", type: "date" }],
    onSave: async (v) => { await rpc("cl_fee_add", { p_business: BID(), p: { student_id: sid, ...v } }); toast("Fee added"); A.softRender(); } });
}
async function feeAdj(fid) {
  const f = await q(sb.from("cl_fees").select("*").eq("id", fid).single());
  formModal({ title: f.title, submitLabel: "Save", values: { discount: +f.discount || "", waive: false },
    fields: [{ key: "discount", label: `Discount ₹ (fee is ${inr(f.amount)})`, type: "number", min: 0 }, { key: "waive", label: "Waive this fee completely (not paid, not due)", type: "checkbox", full: true }],
    onSave: async (v) => { await rpc("cl_fee_adjust", { p_business: BID(), p_fee: fid, p_discount: +v.discount || 0, p_waive: !!v.waive }); toast("Saved"); A.softRender(); } });
}

/* ---------------------------------------------------------------- Fees page */
async function drawFees() {
  const el = $("#cf-view"); await load(true);
  if (!C.fromD) { const d = new Date(); C.fromD = new Date(d.getFullYear(), d.getMonth(), 1, 12).toISOString().slice(0, 10); C.toD = today(); }
  const tabs = `<div class="tabs" role="tablist" style="margin-bottom:14px">${[["due", "Due"], ["paid", "Collected"], ...(owner() ? [["set", "Fee settings"]] : [])].map(([k, l]) => `<button class="tab" role="tab" data-cl="fee-tab" data-id="${k}" aria-selected="${C.feeTab === k}">${l}</button>`).join("")}</div>`;
  if (C.feeTab === "set") {
    const st = C.set || {};
    el.innerHTML = tabs + `<div class="card" style="max-width:640px"><div class="fields">
      <div class="field"><label for="fs-day">Monthly fees are due on day</label><input id="fs-day" type="number" min="1" max="28" value="${st.due_day || 5}"><span class="muted small">Fees for each month are raised on the 1st and are due on this day.</span></div>
      <div class="field"><label for="fs-upi">Your UPI ID <span class="muted">(shown to parents)</span></label><input id="fs-upi" value="${esc(st.upi_id || "")}" placeholder="name@okhdfcbank"></div>
      <div class="field" style="grid-column:1/-1"><label for="fs-note">Note on receipts <span class="muted">(optional)</span></label><input id="fs-note" maxlength="300" value="${esc(st.receipt_note || "")}" placeholder="Fees once paid are not refundable."></div></div>
      <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary" data-cl="fee-set">Save</button><button class="btn" data-cl="fee-run">Raise this month's fees now</button></div></div>`
      + (langOn() || ea("marks_student") ? `<div class="card" style="max-width:640px;margin-top:14px"><h2 style="margin-top:0">WhatsApp messages</h2><div class="fields">
      ${langOn() ? `<div class="field"><label for="mp-lang">Language of messages to parents and students</label><select id="mp-lang">${[["en", "English"], ["hi", "हिंदी (Hindi)"], ["mr", "मराठी (Marathi)"]].map(([v, l]) => `<option value="${v}" ${L() === v ? "selected" : ""}>${l}</option>`).join("")}</select><span class="muted small">Fees, receipts, absences, report cards and marks.</span></div>` : ""}
      ${ea("marks_student") ? `<label class="check" style="grid-column:1/-1"><input type="checkbox" id="mp-stu" ${C.msg?.marks_student !== false ? "checked" : ""}> Also send marks to the student, when the student's number is saved</label><p class="muted small" style="grid-column:1/-1;margin:0">Each mark gets two buttons, Parent and Student. Messages open in your own WhatsApp, so they use no WhatsApp credits.</p>` : ""}
      </div><div class="modal-foot" style="justify-content:flex-start"><button class="btn primary" data-cl="msg-set">Save</button></div></div>` : "");
    return;
  }
  if (C.feeTab === "paid") {
    const pays = await q(sb.from("cl_payments").select("*").eq("business_id", BID()).gte("paid_on", C.fromD).lte("paid_on", C.toD).order("created_at", { ascending: false }).limit(3000));
    const by = (k) => pays.filter((p) => p.mode === k).reduce((a, p) => a + +p.amount, 0), tot = pays.reduce((a, p) => a + +p.amount, 0);
    el.innerHTML = tabs + `<div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap"><label class="small">From <input type="date" id="cf-from" value="${C.fromD}" style="width:auto"></label><label class="small">To <input type="date" id="cf-to" value="${C.toD}" style="width:auto"></label></div>
      <div class="grid g4" style="margin-bottom:14px">${A.kpi("Collected", inr(tot), `${pays.length} receipt${pays.length === 1 ? "" : "s"}`)}${A.kpi("Cash", inr(by("cash")), "")}${A.kpi("UPI", inr(by("upi")), "")}${A.kpi("Card / bank", inr(by("card") + by("bank")), "")}</div>
      <div class="table-wrap"><table><thead><tr><th>Receipt</th><th>Student</th><th>For</th><th style="text-align:right">Amount</th><th></th></tr></thead><tbody>
      ${pays.length ? pays.map((p) => `<tr><td><b>#${p.receipt_no}</b><br><span class="small muted">${fmtDate(p.paid_on)} · ${p.mode.toUpperCase()}</span></td><td>${esc(S(p.student_id)?.name || "")}</td><td class="small">${esc((p.allocations || []).map((a) => a.title).join(", "))}</td>
        <td class="num" style="text-align:right"><b>${inr(p.amount)}</b></td><td style="text-align:right;white-space:nowrap"><button class="btn sm ghost" data-cl="rcpt" data-id="${p.id}">Print</button>${owner() ? `<button class="btn sm ghost danger" data-cl="rcpt-cancel" data-id="${p.id}">Cancel</button>` : ""}</td></tr>`).join("")
        : `<tr><td colspan="5"><div class="empty">No fees collected in these dates.</div></td></tr>`}</tbody></table></div>`;
    $("#cf-from").onchange = (e) => { C.fromD = e.target.value; drawFees(); }; $("#cf-to").onchange = (e) => { C.toD = e.target.value; drawFees(); };
    return;
  }
  await rpc("cl_fees_run", { p_business: BID() }).catch(() => {});
  const f = await q(sb.from("cl_fees").select("*").eq("business_id", BID()).in("status", ["due", "partial"]).order("due_date").limit(10000));
  const by = {}; f.forEach((x) => { const r = (by[x.student_id] = by[x.student_id] || { due: 0, over: 0, since: x.due_date, n: 0 }); const v = +x.amount - +x.discount - +x.paid; r.due += v; r.n++; if (x.due_date < today()) r.over += v; if (x.due_date < r.since) r.since = x.due_date; });
  const rows = Object.entries(by).map(([id, r]) => ({ s: S(id), ...r })).filter((x) => x.s).sort((a, b) => b.over - a.over || b.due - a.due);
  const tot = rows.reduce((a, r) => a + r.due, 0), over = rows.reduce((a, r) => a + r.over, 0);
  el.innerHTML = tabs + `<div class="grid g3" style="margin-bottom:14px">${A.kpi("Total due", inr(tot), `${rows.length} student${rows.length === 1 ? "" : "s"}`)}${A.kpi("Overdue", inr(over), `${rows.filter((r) => r.over > 0).length} past the due date`)}${A.kpi("Due day", `${C.set?.due_day || 5}th`, "of every month")}</div>
    ${!C.set?.upi_id && owner() ? `<p class="note" style="margin-bottom:12px">Add your UPI ID in <a href="#cfees" data-cl="fee-tab" data-id="set">Fee settings</a> so reminders tell parents where to pay.</p>` : ""}
    <div class="table-wrap"><table><thead><tr><th>Student</th><th>Due since</th><th style="text-align:right">Due</th><th></th></tr></thead><tbody>
    ${rows.length ? rows.map((r) => { const days = Math.round((new Date(today()) - new Date(r.since)) / 864e5); return `<tr><td><button class="who link-like" data-cl="stu-open" data-id="${r.s.id}"><b>${esc(r.s.name)}</b><span class="num">${esc(r.s.grade || "")}${r.n > 1 ? ` · ${r.n} fees` : ""}</span></button></td>
      <td class="small ${r.over > 0 ? "bad" : "muted"}">${fmtDate(r.since)}${days > 0 ? `<br>${days} day${days === 1 ? "" : "s"} late` : ""}</td><td class="num" style="text-align:right"><b>${inr(r.due)}</b></td>
      <td><div class="row" style="justify-content:flex-end;gap:6px;flex-wrap:nowrap">${waBtn(r.s.parent_phone, feeMsg(r.s, r.due), "Remind")}<button class="btn sm primary" data-cl="pay" data-id="${r.s.id}">Take fee</button></div></td></tr>`; }).join("")
      : `<tr><td colspan="4"><div class="empty">Nothing due. Fees for next month are raised on the 1st.</div></td></tr>`}</tbody></table></div>`;
}

/* ---------------------------------------------------------------- Batches & timetable */
async function drawBatches() {
  const el = $("#cb-view"); await load(true);
  const act = C.batches.filter((b) => b.active), old = C.batches.filter((b) => !b.active);
  const grid = [1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="tt-day"><b>${DAYS[d]}</b>${act.filter((b) => (b.days || []).includes(d)).sort((a, b) => hm(a.start_time).localeCompare(hm(b.start_time))).map((b) => `<button class="tt-b" data-cl="bat-open" data-id="${b.id}"><span class="small muted">${t12(b.start_time) || "—"}</span>${esc(b.name)}${b.teacher ? `<span class="small muted">${esc(b.teacher)}</span>` : ""}</button>`).join("") || '<span class="small muted">—</span>'}</div>`).join("");
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="muted small">${act.length} active batch${act.length === 1 ? "" : "es"}</span>${A.can("classes") ? `<button class="btn primary" data-cl="bat-new">+ Add batch</button>` : ""}</div>
    ${act.length ? `<div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Weekly timetable</h2></div><div class="tt">${grid}</div></div>` : ""}
    <div class="grid g3">${act.map((b) => { const n = studentsOf(b.id).length; return `<div class="card"><div class="card-head"><h2 style="font-size:17px">${esc(b.name)}</h2>${A.can("classes") ? `<button class="btn sm ghost" data-cl="bat-edit" data-id="${b.id}">Edit</button>` : ""}</div>
      <p class="muted small" style="margin:-6px 0 10px">${esc([b.subject, b.teacher, b.room].filter(Boolean).join(" · "))}</p><p class="small" style="margin:0 0 6px">${esc(when(b))}</p>
      <p class="small" style="margin:0 0 12px"><b>${n}</b>${b.capacity ? ` / ${b.capacity}` : ""} student${n === 1 ? "" : "s"}${feesOk() ? ` · ${inr(b.fee_amount)} ${CYCLE[b.fee_cycle]}` : ""}</p>
      <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm" data-cl="bat-open" data-id="${b.id}">Students</button><button class="btn sm" data-cl="att-go" data-id="${b.id}">Attendance</button>${A.can("classes") ? `<button class="btn sm" data-cl="stu-new" data-id="${b.id}">+ Student</button>` : ""}</div></div>`; }).join("")}</div>
    ${!act.length ? `<div class="card empty">No batches yet. Add your first batch with its days, time and fee.</div>` : ""}
    ${old.length ? `<details style="margin-top:16px"><summary class="muted">Closed batches (${old.length})</summary><div class="list" style="margin-top:8px">${old.map((b) => `<div class="item"><div class="grow"><b>${esc(b.name)}</b></div><button class="btn sm ghost" data-cl="bat-edit" data-id="${b.id}">Edit</button></div>`).join("")}</div></details>` : ""}`;
}
function batchForm(b = null) {
  const v = b || { days: [1, 2, 3, 4, 5], fee_cycle: "monthly", active: true };
  const m = openModal(`<div class="modal-head"><h2>${b ? "Edit batch" : "New batch"}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="bt-f"><div class="fields">
      <div class="field"><label for="bt-name">Batch name</label><input id="bt-name" required maxlength="80" value="${esc(v.name || "")}" placeholder="e.g. Class 10 Maths – Evening"></div>
      <div class="field"><label for="bt-sub">Subject</label><input id="bt-sub" maxlength="60" value="${esc(v.subject || "")}"></div>
      <div class="field"><label for="bt-teacher">Teacher</label><input id="bt-teacher" maxlength="60" value="${esc(v.teacher || "")}"></div>
      <div class="field"><label for="bt-room">Room <span class="muted">(optional)</span></label><input id="bt-room" maxlength="40" value="${esc(v.room || "")}"></div>
      <div class="field" style="grid-column:1/-1"><label>Days</label><div class="chips" id="bt-days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="chip" data-v="${d}" aria-pressed="${(v.days || []).includes(d)}">${DAYS[d]}</button>`).join("")}</div></div>
      <div class="field"><label for="bt-from">Starts at</label><input id="bt-from" type="time" value="${hm(v.start_time)}"></div>
      <div class="field"><label for="bt-to">Ends at</label><input id="bt-to" type="time" value="${hm(v.end_time)}"></div>
      ${feesOk() ? `<div class="field"><label for="bt-fee">Fee ₹</label><input id="bt-fee" type="number" min="0" step="1" value="${+v.fee_amount || ""}"></div>
      <div class="field"><label for="bt-cycle">Charged</label><select id="bt-cycle">${Object.entries({ monthly: "Every month", quarterly: "Every 3 months", one_time: "One time (course fee)" }).map(([k, l]) => `<option value="${k}" ${v.fee_cycle === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label for="bt-cap">Seats <span class="muted">(optional)</span></label><input id="bt-cap" type="number" min="1" value="${v.capacity || ""}"></div>
      ${b ? `<div class="field"><label>&nbsp;</label><label class="check" style="margin:0"><input type="checkbox" id="bt-active" ${v.active ? "checked" : ""}> Batch is running</label></div>` : ""}
    </div><p class="err" id="bt-err"></p><div class="modal-foot">${b && owner() ? `<button type="button" class="btn ghost danger" id="bt-del" style="margin-right:auto">Delete</button>` : ""}<button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`, { wide: true });
  const g = (i) => m.querySelector(i);
  $$("#bt-days .chip", m).forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true")));
  g("#bt-f").onsubmit = async (e) => { e.preventDefault(); const btn = g("button.primary"); btn.disabled = true;
    try { const row = { name: g("#bt-name").value.trim(), subject: g("#bt-sub").value.trim(), teacher: g("#bt-teacher").value.trim(), room: g("#bt-room").value.trim(),
        days: $$('#bt-days .chip[aria-pressed="true"]', m).map((c) => +c.dataset.v), start_time: g("#bt-from").value || null, end_time: g("#bt-to").value || null,
        capacity: +g("#bt-cap").value || null, ...(feesOk() ? { fee_amount: +g("#bt-fee").value || 0, fee_cycle: g("#bt-cycle").value } : {}), ...(b ? { active: g("#bt-active").checked } : {}) };
      if (row.start_time && row.end_time && row.end_time <= row.start_time) throw new Error("End time must be after the start time");
      if (b) await q(sb.from("cl_batches").update(row).eq("id", b.id)); else await q(sb.from("cl_batches").insert({ business_id: BID(), ...row }));
      closeModal(); toast(b ? "Batch saved" : "Batch added"); await load(true); A.softRender(); } catch (x) { g("#bt-err").textContent = x.message; btn.disabled = false; } };
  g("#bt-del") && (g("#bt-del").onclick = async () => { if (!(await confirmBox(`Delete ${b.name}?`, "Its attendance and tests are deleted too. Fees already raised stay. To keep the history, untick “Batch is running” instead.", "Delete", { danger: true }))) return;
    await guard(null, async () => { await q(sb.from("cl_batches").delete().eq("id", b.id)); toast("Deleted"); await load(true); A.softRender(); }); });
}
async function batchSheet(bid) {
  await load(); const b = B(bid), list = studentsOf(bid);
  openModal(`<div class="modal-head"><h2>${esc(b.name)}</h2><button class="btn ghost" data-close>Close</button></div><p class="muted" style="margin-top:-4px">${esc(when(b))}${b.teacher ? " · " + esc(b.teacher) : ""}</p>
    <div class="row" style="gap:8px;margin:10px 0"><button class="btn" data-cl="att-go" data-id="${bid}">Attendance</button>${A.can("classes") ? `<button class="btn" data-cl="stu-new" data-id="${bid}">+ New student</button>` : ""}
    ${list.length ? `<button class="btn" data-cl="bat-wa" data-id="${bid}">Message parents</button>` : ""}</div>
    ${list.length ? `<div class="list">${list.map((s) => `<div class="item"><div class="grow"><button class="link-like" data-cl="stu-open" data-id="${s.id}"><b>${esc(s.name)}</b></button><span class="muted small">#${s.admission_no}${s.grade ? " · " + esc(s.grade) : ""}</span></div>${waBtn(s.parent_phone, greet(s), "WhatsApp")}</div>`).join("")}</div>` : `<div class="empty">No students in this batch yet.</div>`}`, { wide: true });
}
function batchMessage(bid) {
  const b = B(bid), list = studentsOf(bid).filter((s) => s.parent_phone);
  const m = openModal(`<div class="modal-head"><h2>Message ${esc(b.name)} parents</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="field"><label for="bm-txt">Message</label><textarea id="bm-txt" rows="4">Dear parent, ${b.name} class is cancelled tomorrow. Regular classes resume the day after. – ${biz().name}</textarea></div>
    <p class="small muted">Tap each name to open WhatsApp with this message. ${A.hasMod("bulk_whatsapp") ? "To send to everyone at once, use WhatsApp → Broadcast." : ""}</p>
    <div class="list" id="bm-list">${list.map((s) => `<a class="item" target="_blank" rel="noopener" data-ph="${esc(s.parent_phone)}" href="#"><div class="grow"><b>${esc(s.name)}</b><span class="muted small">${esc(s.parent_name || "")} · ${esc(prettyPhone(s.parent_phone))}</span></div><span class="btn sm wa">Send</span></a>`).join("")}</div>`, { wide: true });
  $$("#bm-list a", m).forEach((a) => (a.onclick = () => { a.href = wa(a.dataset.ph, m.querySelector("#bm-txt").value); a.style.opacity = 0.55; }));
}

/* ---------------------------------------------------------------- Attendance */
async function drawAtt() {
  const el = $("#ca-view"); await load(true);
  C.attDay = C.attDay || today();
  const dow = new Date(C.attDay + "T00:00:00").getDay(), act = C.batches.filter((b) => b.active);
  const dayB = act.filter((b) => (b.days || []).includes(dow)); if (!C.attBatch || !B(C.attBatch)) C.attBatch = (dayB[0] || act[0])?.id || null;
  if (!act.length) { el.innerHTML = `<div class="card empty">Add a batch first. <a href="#cbatches">Batches & timetable</a></div>`; return; }
  const b = B(C.attBatch), list = studentsOf(b.id);
  const rows = await q(sb.from("cl_attendance").select("student_id,status").eq("batch_id", b.id).eq("day", C.attDay)); const have = Object.fromEntries(rows.map((r) => [r.student_id, r.status]));
  el.innerHTML = `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><input type="date" id="ca-day" value="${C.attDay}" max="${today()}" style="width:auto" aria-label="Day">
      <select id="ca-batch" style="width:auto" aria-label="Batch">${dayB.length ? `<optgroup label="${DAYS[dow]}'s batches">${dayB.map((x) => `<option value="${x.id}" ${x.id === b.id ? "selected" : ""}>${esc(x.name)}${x.start_time ? " · " + t12(x.start_time) : ""}</option>`).join("")}</optgroup>` : ""}
      <optgroup label="All batches">${act.filter((x) => !dayB.includes(x)).map((x) => `<option value="${x.id}" ${x.id === b.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</optgroup></select>
      <button class="btn" data-cl="att-reg">Month register</button></div>
    ${!(b.days || []).includes(dow) ? `<p class="note" style="margin-bottom:12px">${esc(b.name)} doesn't usually meet on ${DAYS[dow]}s. You can still mark an extra class.</p>` : ""}
    ${list.length ? `<div class="card"><div class="card-head"><h2>${esc(b.name)} · ${fmtDate(C.attDay)}</h2><div class="row" style="gap:6px"><button class="btn sm" data-cl="att-all" data-id="P">All present</button><button class="btn sm ghost" data-cl="att-all" data-id="A">All absent</button></div></div>
      ${rows.length ? `<p class="small good" style="margin-top:-6px">✓ Marked. Change anything and save again.</p>` : `<p class="small muted" style="margin-top:-6px">Everyone starts as present. Tap the ones who are absent.</p>`}
      <div class="list" id="ca-list">${list.map((s) => { const st = have[s.id] || "P"; return `<div class="item" data-s="${s.id}"><div class="grow"><b>${esc(s.name)}</b><span class="muted small">#${s.admission_no}</span></div>
        <div class="chips att-chips">${Object.entries(ATT).map(([k, [l]]) => `<button type="button" class="chip att-${k}" data-v="${k}" aria-pressed="${st === k}" title="${l}">${l}</button>`).join("")}</div></div>`; }).join("")}</div>
      <div class="modal-foot" style="justify-content:space-between"><span class="small muted" id="ca-sum"></span><button class="btn primary" data-cl="att-save">Save attendance</button></div></div>
      <div id="ca-after"></div>` : `<div class="card empty">No students in ${esc(b.name)} yet.</div>`}`;
  $("#ca-day").onchange = (e) => { C.attDay = e.target.value; C.attBatch = null; drawAtt(); };
  $("#ca-batch").onchange = (e) => { C.attBatch = e.target.value; drawAtt(); };
  const sum = () => { const c = { P: 0, A: 0, L: 0, E: 0 }; $$("#ca-list .item", el).forEach((it) => c[$('.chip[aria-pressed="true"]', it)?.dataset.v || "P"]++); $("#ca-sum") && ($("#ca-sum").textContent = `${c.P} present · ${c.A} absent${c.L ? ` · ${c.L} late` : ""}${c.E ? ` · ${c.E} on leave` : ""}`); };
  $$("#ca-list .item", el).forEach((it) => $$(".chip", it).forEach((c) => (c.onclick = () => { $$(".chip", it).forEach((x) => x.setAttribute("aria-pressed", x === c)); sum(); })));
  C.attSum = sum; sum();
}
async function attSave(btn) {
  const b = B(C.attBatch), items = $$("#ca-list .item");
  const rows = items.map((it) => ({ business_id: BID(), batch_id: b.id, student_id: it.dataset.s, day: C.attDay, status: $('.chip[aria-pressed="true"]', it)?.dataset.v || "P" }));
  await guard(btn, async () => {
    await q(sb.from("cl_attendance").upsert(rows, { onConflict: "batch_id,student_id,day" }));
    const abs = rows.filter((r) => r.status === "A").map((r) => S(r.student_id)).filter(Boolean);
    toast(`Attendance saved for ${b.name}`);
    $("#ca-after").innerHTML = abs.length ? `<div class="card" style="margin-top:14px"><div class="card-head"><h2>Tell parents of absent students</h2></div><div class="list">${abs.map((s) => `<div class="item"><div class="grow"><b>${esc(s.name)}</b><span class="muted small">${esc(s.parent_name || "")} ${esc(prettyPhone(s.parent_phone))}</span></div>${waBtn(s.parent_phone, absentMsg(s, b, C.attDay), "Send")}</div>`).join("")}</div></div>` : "";
  });
}
async function attRegister() {
  const b = B(C.attBatch), d0 = new Date(C.attDay + "T00:00:00"), y = d0.getFullYear(), mo = d0.getMonth(), days = new Date(y, mo + 1, 0).getDate();
  const from = `${y}-${String(mo + 1).padStart(2, "0")}-01`, to = `${y}-${String(mo + 1).padStart(2, "0")}-${days}`;
  const rows = await q(sb.from("cl_attendance").select("student_id,day,status").eq("batch_id", b.id).gte("day", from).lte("day", to));
  const map = {}; rows.forEach((r) => (map[r.student_id + r.day] = r.status)); const held = [...new Set(rows.map((r) => r.day))].sort();
  const list = studentsOf(b.id);
  openModal(`<div class="modal-head"><h2>${esc(b.name)} · ${d0.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h2><button class="btn ghost" data-close>Close</button></div>
    ${held.length ? `<div class="table-wrap"><table style="min-width:0;font-size:13px"><thead><tr><th>Student</th>${held.map((d) => `<th style="text-align:center;padding:6px 4px">${+d.slice(8)}</th>`).join("")}<th style="text-align:right">%</th></tr></thead><tbody>
    ${list.map((s) => { const xs = held.map((d) => map[s.id + d]), p = xs.filter((x) => x === "P" || x === "L").length, c = xs.filter((x) => x && x !== "E").length;
      return `<tr><td style="white-space:nowrap">${esc(s.name)}</td>${xs.map((x) => `<td style="text-align:center;padding:6px 4px;${x === "A" ? "color:var(--bad);font-weight:700" : x ? "" : "color:var(--ink-3)"}">${x || "·"}</td>`).join("")}<td class="num" style="text-align:right">${c ? Math.round((100 * p) / c) : "—"}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="small muted">P present · A absent · L late · E leave · ${held.length} class${held.length === 1 ? "" : "es"} held</p>` : `<div class="empty">No attendance marked this month.</div>`}`, { wide: true });
}

/* ---------------------------------------------------------------- Enquiries */
async function drawEnq() {
  const el = $("#ce-view"); await load();
  const all = await q(sb.from("cl_enquiries").select("*").eq("business_id", BID()).order("created_at", { ascending: false }).limit(2000));
  const open = (e) => ["new", "follow_up", "demo"].includes(e.status), dueToday = (e) => open(e) && (e.next_follow || e.demo_date || e.created_at.slice(0, 10)) <= today();
  const list = all.filter((e) => (C.enqF === "open" ? open(e) : C.enqF === "due" ? dueToday(e) : e.status === C.enqF))
    .sort((a, b) => (a.next_follow || a.demo_date || "9").localeCompare(b.next_follow || b.demo_date || "9"));
  const m0 = today().slice(0, 7), month = all.filter((e) => e.created_at.slice(0, 7) === m0), joined = all.filter((e) => e.status === "joined" && e.updated_at.slice(0, 7) === m0);
  const src = {}; all.filter((e) => e.created_at > new Date(Date.now() - 90 * 864e5).toISOString()).forEach((e) => (src[e.source] = (src[e.source] || 0) + 1));
  const best = Object.entries(src).sort((a, b) => b[1] - a[1])[0];
  el.innerHTML = `<div class="grid g4" style="margin-bottom:14px">${A.kpi("Open enquiries", nfmt(all.filter(open).length), `${all.filter(dueToday).length} to follow up today`)}
      ${A.kpi("This month", nfmt(month.length), "new enquiries")}${A.kpi("Joined this month", nfmt(joined.length), month.length ? Math.round((100 * joined.length) / month.length) + "% of this month's enquiries" : "")}
      ${A.kpi("Best source · 90 days", best ? (SOURCES.find((x) => x[0] === best[0]) || ["", "Other"])[1] : "—", best ? `${best[1]} enquiries` : "")}</div>
    <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px"><div class="chips">${[["due", "Follow up today"], ["open", "All open"], ["demo", "Demo class"], ["joined", "Joined"], ["lost", "Lost"]].map(([k, l]) => `<button class="chip" data-cl="enq-f" data-id="${k}" aria-pressed="${C.enqF === k}">${l}</button>`).join("")}</div>
      <button class="btn primary" data-cl="enq-new">+ Add enquiry</button></div>
    ${list.length ? `<div class="list">${list.map((e) => `<div class="item"><div class="grow"><b>${esc(e.name)}</b> <span class="pill ${ENQ[e.status][1]}">${ENQ[e.status][0]}</span>
      <span class="muted small">${esc([e.grade, e.interest, (SOURCES.find((x) => x[0] === e.source) || [])[1]].filter(Boolean).join(" · "))}${e.phone ? ` · <span class="num">${esc(prettyPhone(e.phone))}</span>` : ""}</span>
      <span class="small">${e.next_follow && open(e) ? `<span class="${e.next_follow <= today() ? "bad" : "muted"}">Follow up ${e.next_follow === today() ? "today" : fmtDate(e.next_follow)}</span>` : ""}${e.demo_date ? ` · Demo ${fmtDate(e.demo_date)}` : ""}${e.notes ? ` · ${esc(e.notes)}` : ""}</span></div>
      ${waBtn(e.phone, `Hi ${first(e.parent_name || e.name)}, this is ${biz().name}. Thank you for your enquiry${e.interest ? " about " + e.interest : ""}. Would you like to book a free demo class this week?`)}
      ${open(e) && A.can("classes") ? `<button class="btn sm primary" data-cl="enq-join" data-id="${e.id}">Admit</button>` : ""}<button class="btn sm ghost" data-cl="enq-edit" data-id="${e.id}">Update</button></div>`).join("")}</div>`
      : `<div class="card empty">${C.enqF === "due" ? "No follow-ups due today." : "No enquiries here."}</div>`}`;
  C.enqAll = all;
}
async function enqForm(id = null) {
  const e = id ? (C.enqAll || []).find((x) => x.id === id) || (await q(sb.from("cl_enquiries").select("*").eq("id", id).single())) : null;
  const tomorrow = new Date(Date.now() + 864e5 + 5.5 * 36e5).toISOString().slice(0, 10);
  formModal({ title: e ? `Update · ${e.name}` : "New enquiry", submitLabel: "Save", values: e || { source: "walk_in", status: "new", next_follow: tomorrow },
    fields: [{ key: "name", label: "Student's name", required: true }, { key: "phone", label: "Phone (WhatsApp)", type: "tel" }, { key: "parent_name", label: "Parent's name" }, { key: "grade", label: "Class / course", placeholder: "Class 9" },
      { key: "interest", label: "Interested in", placeholder: "Maths, JEE batch…" }, { key: "source", label: "How did they find you?", type: "select", options: SOURCES },
      { key: "status", label: "Status", type: "select", options: Object.entries(ENQ).map(([k, [l]]) => [k, l]) }, { key: "next_follow", label: "Next follow-up", type: "date" },
      { key: "demo_date", label: "Demo class on", type: "date" }, { key: "notes", label: "Notes", full: true }],
    onSave: async (v) => { const row = { ...v, phone: String(v.phone || "").replace(/\D/g, ""), next_follow: v.next_follow || null, demo_date: v.demo_date || null, updated_at: new Date().toISOString() };
      if (row.phone.length === 10) row.phone = "91" + row.phone;
      if (e) await q(sb.from("cl_enquiries").update(row).eq("id", e.id)); else await q(sb.from("cl_enquiries").insert({ business_id: BID(), ...row }));
      toast("Saved"); A.softRender(); } });
}

/* ---------------------------------------------------------------- Tests & marks */
async function drawTests() {
  const el = $("#ct-view"); await load(true);
  let qy = sb.from("cl_tests").select("*").eq("business_id", BID()).order("test_date", { ascending: false }).limit(300); if (C.testBatch) qy = qy.eq("batch_id", C.testBatch);
  const tests = await q(qy), ids = tests.map((t) => t.id);
  const marks = ids.length ? await q(sb.from("cl_marks").select("test_id,marks,absent").in("test_id", ids)) : [];
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px"><select id="ct-batch" style="width:auto" aria-label="Batch"><option value="">All batches</option>${C.batches.map((b) => `<option value="${b.id}" ${C.testBatch === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>
    ${A.can("classes") ? `<button class="btn primary" data-cl="test-new">+ Add test</button>` : ""}</div>
    ${tests.length ? `<div class="table-wrap"><table><thead><tr><th>Test</th><th>Batch</th><th>Date</th><th style="text-align:right">Average</th><th style="text-align:right">Highest</th><th></th></tr></thead><tbody>
    ${tests.map((t) => { const ms = marks.filter((m) => m.test_id === t.id && m.marks != null).map((m) => +m.marks), avg = ms.length ? ms.reduce((a, x) => a + x, 0) / ms.length : null;
      return `<tr><td><b>${esc(t.name)}</b>${t.subject || t.term ? `<br><span class="small muted">${esc([t.subject, t.term].filter(Boolean).join(" · "))}</span>` : ""}</td><td class="small">${esc(B(t.batch_id)?.name || "")}</td><td class="small">${fmtDate(t.test_date)}</td>
        <td class="num" style="text-align:right">${avg == null ? "—" : `${avg.toFixed(1)}/${+t.max_marks}`}</td><td class="num" style="text-align:right">${ms.length ? `${Math.max(...ms)}/${+t.max_marks}` : "—"}</td>
        <td style="text-align:right"><button class="btn sm ${ms.length ? "" : "primary"}" data-cl="marks" data-id="${t.id}">${ms.length ? "Marks & results" : "Enter marks"}</button></td></tr>`; }).join("")}</tbody></table></div>`
      : `<div class="card empty">No tests yet. Add a test, enter marks, and parents see the result and rank on their link.</div>`}`;
  $("#ct-batch").onchange = (e) => { C.testBatch = e.target.value; drawTests(); };
}
function testForm() {
  formModal({ title: "New test", submitLabel: "Add & enter marks", values: { batch_id: C.testBatch || C.batches.find((b) => b.active)?.id, test_date: today(), max_marks: 100, term: "" },
    fields: [{ key: "name", label: "Test name", required: true, placeholder: "Unit test 3" }, { key: "batch_id", label: "Batch", type: "select", options: C.batches.filter((b) => b.active).map((b) => [b.id, b.name]) },
      { key: "subject", label: "Subject", placeholder: isSchool() ? "Maths" : "Optional" }, { key: "test_date", label: "Date", type: "date" }, { key: "max_marks", label: "Out of (max marks)", type: "number", min: 1 },
      ...(isSchool() ? [{ key: "term", label: "Exam / term (for the report card)", type: "select", options: [["", "Class test only (not on report card)"], ...((C.set?.school?.terms || ["Term 1", "Term 2"]).map((x) => [x, x]))] }] : [])],
    onSave: async (v) => { const t = await q(sb.from("cl_tests").insert({ business_id: BID(), ...v, max_marks: +v.max_marks || 100 }).select("id").single()); setTimeout(() => marksForm(t.id), 50); A.softRender(); } });
}
async function marksForm(tid) {
  const t = await q(sb.from("cl_tests").select("*").eq("id", tid).single()); await load();
  const have = Object.fromEntries((await q(sb.from("cl_marks").select("*").eq("test_id", tid))).map((m) => [m.student_id, m]));
  const inBatch = studentsOf(t.batch_id), list = inBatch.concat(Object.keys(have).map(S).filter((s) => s && !inBatch.includes(s)));
  const scored = list.map((s) => have[s.id]).filter((m) => m && m.marks != null).map((m) => +m.marks).sort((a, b) => b - a);
  const rank = (v) => scored.indexOf(v) + 1, avg = scored.length ? (scored.reduce((a, x) => a + x, 0) / scored.length).toFixed(1) : null;
  const m = openModal(`<div class="modal-head"><h2>${esc(t.name)} · ${esc(B(t.batch_id)?.name || "")}</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="muted" style="margin-top:-4px">${fmtDate(t.test_date)} · out of ${+t.max_marks}${scored.length ? ` · average ${avg} · highest ${scored[0]}` : ""}</p>
    <form id="mk-f"><div class="table-wrap"><table style="min-width:0"><thead><tr><th>Student</th><th style="width:110px">Marks</th><th>Absent</th><th>Remark</th><th>Rank</th><th></th></tr></thead><tbody>
    ${list.map((s) => { const x = have[s.id], got = x && x.marks != null; return `<tr data-s="${s.id}"><td>${esc(s.name)}</td><td><input class="mk-m" type="number" min="0" max="${+t.max_marks}" step="0.5" value="${got ? +x.marks : ""}" style="width:90px" aria-label="Marks for ${esc(s.name)}"></td>
      <td><input class="mk-a" type="checkbox" ${x?.absent ? "checked" : ""} aria-label="Absent"></td><td><input class="mk-r" maxlength="120" value="${esc(x?.remark || "")}" placeholder="Optional"></td>
      <td class="num">${got ? "#" + rank(+x.marks) : ""}</td>
      <td>${got ? (() => { const k = { m: +x.marks, max: +t.max_marks, test: t.name, rank: rank(+x.marks), of: scored.length, avg };
        return marksStuOn() ? `<div class="row" style="gap:4px;flex-wrap:nowrap">${waBtn(s.parent_phone, marksMsg(s, k), "Parent")}${waBtn(s.phone, marksMsg(s, k, true), "Student")}</div>` : waBtn(s.parent_phone, marksMsg(s, k), "Send"); })() : ""}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="err" id="mk-err"></p><div class="modal-foot">${owner() ? `<button type="button" class="btn ghost danger" id="mk-del" style="margin-right:auto">Delete test</button>` : ""}<button type="button" class="btn" data-close>Close</button><button class="btn primary">Save marks</button></div></form>`, { wide: true });
  m.querySelector("#mk-f").onsubmit = async (e) => { e.preventDefault(); const btn = m.querySelector("button.primary"); btn.disabled = true;
    try { const rows = $$("tbody tr", m).map((tr) => { const mk = tr.querySelector(".mk-m").value, ab = tr.querySelector(".mk-a").checked;
        if (mk !== "" && (+mk < 0 || +mk > +t.max_marks)) throw new Error(`Marks must be 0 to ${+t.max_marks}`);
        return { test_id: tid, student_id: tr.dataset.s, business_id: BID(), marks: ab || mk === "" ? null : +mk, absent: ab, remark: tr.querySelector(".mk-r").value.trim() }; }).filter((r) => r.marks != null || r.absent || r.remark);
      if (rows.length) await q(sb.from("cl_marks").upsert(rows, { onConflict: "test_id,student_id" }));
      toast("Marks saved"); closeModal(); marksForm(tid); A.softRender(); } catch (x) { m.querySelector("#mk-err").textContent = x.message; btn.disabled = false; } };
  m.querySelector("#mk-del") && (m.querySelector("#mk-del").onclick = async () => { if (!(await confirmBox(`Delete ${t.name}?`, "All marks for this test are deleted.", "Delete", { danger: true }))) return; await q(sb.from("cl_tests").delete().eq("id", tid)); closeModal(); toast("Deleted"); A.softRender(); });
}

/* ---------------------------------------------------------------- events */
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-cl]"); if (!el || !A) return; const a = el.dataset.cl, id = el.dataset.id;
  if (el.tagName === "A") e.preventDefault();
  try {
    if (a === "stu-new") { closeModal(); await load(); studentForm(null, id ? { batch_id: id } : {}); }
    if (a === "stu-edit") { closeModal(); studentForm(S(id)); }
    if (a === "stu-open") await studentSheet(id);
    if (a === "copy-link") copy(reportLink(S(id)), "Parent link");
    if (a === "pay") { closeModal(); await payForm(id); }
    if (a === "rcpt") await printReceipt(id);
    if (a === "rcpt-cancel") { if (!(await confirmBox("Cancel this receipt?", "The amount goes back to due on the student's fees.", "Cancel receipt", { danger: true }))) return; await rpc("cl_pay_cancel", { p_business: BID(), p_payment: id }); toast("Receipt cancelled"); A.softRender(); }
    if (a === "fee-add") { closeModal(); feeAdd(id); }
    if (a === "fee-adj") { closeModal(); await feeAdj(id); }
    if (a === "fee-tab") { C.feeTab = id; if (location.hash !== "#cfees") location.hash = "#cfees"; else drawFees(); }
    if (a === "msg-set") await guard(el, async () => { C.msg = await rpc("cl_msg_prefs_save", { p_business: BID(), p_lang: $("#mp-lang") ? $("#mp-lang").value : null, p_marks_student: $("#mp-stu") ? $("#mp-stu").checked : null }); toast("Saved"); drawFees(); });
    if (a === "fee-set") await guard(el, async () => { await rpc("cl_settings_save", { p_business: BID(), p: { due_day: +$("#fs-day").value, upi_id: $("#fs-upi").value, receipt_note: $("#fs-note").value } }); await load(true); toast("Saved"); });
    if (a === "fee-run") await guard(el, async () => { const n = await rpc("cl_fees_run", { p_business: BID() }); toast(n ? `${n} fee${n === 1 ? "" : "s"} raised` : "All fees are already raised"); });
    if (a === "bat-new") batchForm();
    if (a === "bat-edit") { closeModal(); batchForm(B(id)); }
    if (a === "bat-open") await batchSheet(id);
    if (a === "bat-wa") { closeModal(); batchMessage(id); }
    if (a === "att-go") { closeModal(); C.attBatch = id; C.attDay = today(); if (location.hash !== "#catt") location.hash = "#catt"; else drawAtt(); }
    if (a === "att-all") { $$("#ca-list .item").forEach((it) => $$(".chip", it).forEach((c) => c.setAttribute("aria-pressed", c.dataset.v === id))); C.attSum?.(); }
    if (a === "att-save") await attSave(el);
    if (a === "att-reg") await attRegister();
    if (a === "enq-new") await enqForm();
    if (a === "enq-edit") { closeModal(); await enqForm(id); }
    if (a === "enq-f") { C.enqF = id; drawEnq(); }
    if (a === "enq-join") { const en = (C.enqAll || []).find((x) => x.id === id); await load();
      studentForm(null, { name: en.name, grade: en.grade, parent_name: en.parent_name, parent_phone: en.phone, enquiry_id: en.id }); }
    if (a === "test-new") testForm();
    if (a === "marks") await marksForm(id);
  } catch (x) { err(x); }
});

const wrap = (id, fn) => async () => { const v = $("#" + id); if (!v) return; try { await fn(); } catch (e) { v.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; } };
const css = `<style id="cl-css">
.tt{display:grid;grid-template-columns:repeat(7,minmax(110px,1fr));gap:8px;overflow-x:auto}
.tt-day{display:flex;flex-direction:column;gap:6px;min-width:110px}
.tt-day>b{font-size:13px;color:var(--ink-3);padding:0 2px}
.tt-b{display:flex;flex-direction:column;align-items:flex-start;text-align:left;gap:1px;padding:8px 10px;border:1px solid var(--line);border-left:3px solid var(--accent);border-radius:10px;background:var(--card);font:inherit;font-size:14px;font-weight:600;cursor:pointer}
.tt-b:hover{background:var(--paper)}
.att-chips .chip{padding:6px 10px}
.att-chips .att-A[aria-pressed=true]{background:var(--bad);border-color:var(--bad);color:#fff}
.att-chips .att-P[aria-pressed=true]{background:var(--good);border-color:var(--good);color:#fff}
.att-chips .att-L[aria-pressed=true]{background:#b45309;border-color:#b45309;color:#fff}
#cd-view .card .item{flex-wrap:wrap;row-gap:6px}
@media (max-width:700px){#ca-list .item{flex-wrap:wrap}.att-chips{width:100%}}
</style>`;
export function registerClasses(api) {
  A = api;
  const view = (id, title, sub) => () => (document.getElementById("cl-css") ? "" : css) + api.head(title, sub) + `<div id="${id}">${spin}</div>`;
  api.VIEWS.cdash = view("cd-view", "Today", "Classes, attendance, fees and follow-ups at a glance");
  api.after.cdash = wrap("cd-view", drawDash);
  api.VIEWS.cstudents = view("cs-view", "Students", "Admissions, batches, parents and fees");
  api.after.cstudents = wrap("cs-view", drawStudents);
  api.VIEWS.cbatches = view("cb-view", "Batches & timetable", "Your batches, days, times and fees");
  api.after.cbatches = wrap("cb-view", drawBatches);
  api.VIEWS.catt = view("ca-view", "Attendance", "Mark a batch in a few taps; tell parents of absent students");
  api.after.catt = wrap("ca-view", drawAtt);
  api.VIEWS.cfees = view("cf-view", "Fees", "What's due, reminders, receipts and collections");
  api.after.cfees = wrap("cf-view", drawFees);
  api.VIEWS.cenq = view("ce-view", "Enquiries", "New admissions: follow-ups, demo classes and who joined");
  api.after.cenq = wrap("ce-view", drawEnq);
  api.VIEWS.ctests = view("ct-view", "Tests & marks", "Enter marks, see ranks and share results with parents");
  api.after.ctests = wrap("ct-view", drawTests);
}
