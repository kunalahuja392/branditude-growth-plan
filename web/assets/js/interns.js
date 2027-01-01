// Branditude intern portal: interns.branditudeglobal.com (also scale.branditudeglobal.com/interns).
// Admin (Branditude team logins and mentors): dashboard, task assignment (groups, subtasks, voice + transcript, photos, links, login details),
//   clients pipeline with quotation, interns (attendance, clients, task progress, sales targets), calendar & meetings, daily reports, rules.
// Interns: check in / out (on-time rule), mail, tasks ("working on it" tick), clients, notifications, attendance, daily reports.
// Attendance rules come from the Growth Plan staff-attendance module when it is linked (Rules tab).
import { sb, q, friendly, logout } from "./sb.js";
import { $, $$, esc, toast, openModal, closeModal, confirmBox, formModal, fmtDate, fmtShort, ico, inr, copy } from "./ui.js";
import { makePoints } from "./in-points.js";

const IST = "Asia/Kolkata";
const tIST = (t) => (t ? new Date(t).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }) : "—");
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: IST });
const addDays = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
const hrs = (a) => (a?.check_in && a?.check_out ? (new Date(a.check_out) - new Date(a.check_in)) / 36e5 : 0);
const rpc = (fn, a) => q(sb.rpc(fn, a));
const main = $("#in-main");
const S = { me: null, tab: "", people: [], groups: [], tasksView: "mine", taskKind: "", files: [], month: todayIST().slice(0, 7), cf: "", day: todayIST(), iv: "people" };
const PRI = { high: ["High", "bad"], normal: ["Normal", "info"], low: ["Low", ""] };
const STATUS = { todo: "To do", doing: "Working on it", review: "Submitted", done: "Done" };
const KIND = { pending: ["Pending", "warn"], in_progress: ["In progress", "info"], overdue: ["Delayed", "bad"], completed: ["Completed", "good"] };
const RSTAT = { pending: ["Waiting for approval", "warn"], approved: ["Approved ✓", "good"], returned: ["Sent back", "bad"] };
const CST = [["validated", "Validated", ""], ["demo_booked", "Demo booked", "info"], ["demo_given", "Demo given", "info"], ["free_trial", "Free trial accepted", "info"], ["followed_up", "Followed up", "warn"],
  ["quotation", "Quotation (pricing explained)", "warn"], ["continued", "Continued", "good"], ["dropped", "Dropped", "bad"]];
const cst = (k) => CST.find((c) => c[0] === k) || [k, k, ""];
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const isMgr = () => !!S.me?.manager;
const myId = () => S.me?.person?.id || null;
const nameOf = (id) => S.people.find((p) => p.id === id)?.name || "—";
const grpOf = (id) => S.groups.find((g) => g.id === id);
const grpLabel = (id) => { const g = grpOf(id); return g ? `Group ${g.no}${g.name ? " · " + g.name : ""}` : ""; };
const kindOf = (t) => (t.status === "done" ? "completed" : (t.delays > 0 && t.status !== "review") || (t.due_date && t.due_date < todayIST()) ? "overdue" : t.status === "doing" || t.status === "review" ? "in_progress" : "pending");
const hrefOf = (u) => (/^https?:\/\//i.test(u) ? u : "https://" + u);
const waLink = (ph, txt = "") => { const d = String(ph || "").replace(/\D/g, ""); return d ? `https://wa.me/${d.length === 10 ? "91" + d : d}${txt ? "?text=" + encodeURIComponent(txt) : ""}` : ""; };
const empty = (t) => `<div class="card empty">${t}</div>`;
const view = () => $("#in-view");

/* ---------------------------------------------------------------- sign in */
function signIn(msg = "") {
  main.innerHTML = `<div class="auth-wrap"><div class="auth">
    <div class="row" style="gap:10px"><div class="brand-mark"><img src="https://scale.branditudeglobal.com/assets/img/branditude-mark.svg" alt="" width="26" height="26"></div><b style="font:800 17px var(--display, inherit)">Branditude Interns</b></div>
    <h1 style="margin:18px 0 4px;font-size:24px">Sign in</h1><p class="muted" style="margin:0 0 14px">Use the email your mentor added for you.</p>
    <form id="si"><div class="field"><label for="si-e">Email</label><input id="si-e" type="email" required autocomplete="email"></div>
      <div class="field"><label for="si-p">Password</label><input id="si-p" type="password" autocomplete="current-password" placeholder="Leave empty to get a sign-in link"></div>
      <button class="btn primary" style="width:100%;justify-content:center">Sign in</button></form>
    <div class="row" style="justify-content:space-between;margin-top:10px"><button class="btn ghost sm" id="si-link">Email me a sign-in link</button><button class="btn ghost sm" id="si-forgot">Forgot password?</button></div>
    <p class="err" id="si-err" role="alert">${esc(msg)}</p><p class="ok-msg" id="si-ok" role="status"></p></div></div>`;
  const back = location.origin + location.pathname, e = () => $("#si-e").value.trim(), err = (m) => ($("#si-err").textContent = m), ok = (m) => ($("#si-ok").textContent = m);
  $("#si").onsubmit = async (ev) => { ev.preventDefault(); err(""); if (!$("#si-p").value) return $("#si-link").click();
    const { error } = await sb.auth.signInWithPassword({ email: e(), password: $("#si-p").value }); if (error) return err(friendly(error)); boot(); };
  $("#si-link").onclick = async () => { err(""); if (!e()) return err("Enter your email first");
    const { error } = await sb.auth.signInWithOtp({ email: e(), options: { emailRedirectTo: back, shouldCreateUser: true } }); error ? err(friendly(error)) : ok("Check your email and tap the link to sign in."); };
  $("#si-forgot").onclick = async () => { err(""); if (!e()) return err("Enter your email first");
    const { error } = await sb.auth.resetPasswordForEmail(e(), { redirectTo: back }); error ? err(friendly(error)) : ok("We sent you a link to set a new password."); };
}
sb.auth.onAuthStateChange((ev) => {
  if (ev === "PASSWORD_RECOVERY" || (ev === "SIGNED_IN" && /type=(invite|recovery)/.test(window.__IN_HASH || ""))) setTimeout(() => {
    window.__IN_HASH = "";
    formModal({ title: "Set your password", submitLabel: "Save password", fields: [{ key: "pw", label: "New password (8+ characters)", type: "password", required: true }],
      onSave: async (v) => { if ((v.pw || "").length < 8) throw new Error("Use at least 8 characters"); const { error } = await sb.auth.updateUser({ password: v.pw }); if (error) throw error; toast("Password saved"); } });
  }, 800);
});


/* ---------------------------------------------------------------- shell */
let booting = false;
async function boot() {
  if (booting) return; booting = true; setTimeout(() => (booting = false), 1500);
  main.innerHTML = `<div class="loading" style="padding:80px"><span class="spinner"></span></div>`;
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return signIn();
  S.uid = session.user.id;
  try { S.me = await rpc("in_me"); } catch (e) { return signIn(e.message); }
  if (!S.me.person && !S.me.manager) {
    main.innerHTML = `<div class="auth-wrap"><div class="auth"><h1 style="font-size:22px">You're not on the intern list yet</h1>
      <p>You're signed in as <b>${esc(S.me.email || "")}</b>. Ask your mentor to add this email in the intern portal, then open this page again.</p>
      <button class="btn" id="so">Sign out</button></div></div>`;
    return ($("#so").onclick = () => logout().then(() => signIn()));
  }
  [S.people, S.groups, S.leadsOk] = await Promise.all([rpc("in_people_public").catch(() => []), q(sb.from("in_groups").select("*").order("no")).catch(() => []), rpc("in_on_sales_team").catch(() => false)]);
  await P.load();
  S.meetsOk = await rpc("in_meet_mine").then(() => true, () => false);   // hidden until the weekly meets setup has run
  const want = (location.hash || "").slice(1).split("?")[0]; S.tab = want || (isMgr() ? "dash" : "today");
  draw();
  if (S.me.person?.must_change_pw) forcePw();
}
const ptsTab = () => (S.pts ? [["points", "Points", "chart"]] : []);
const TABS = () => isMgr()
  ? [["dash", "Dashboard", "dash"], ["calendar", "My schedule & tasks", "book"], ["gpatt", "Attendance & stipend", "clock"], ...(myId() ? [["today", "Check in", "clock"]] : []), ["tasks", "Tasks", "check"], ...ptsTab(), ["clients", "CRM", "store"], ["leads", "New leads", "bell"], ["interns", "Interns", "users"], ...(S.meetsOk ? [["meets", "Weekly meets", "book"]] : []),
     ["reports", "Daily reports", "receipt"], ["feedback", "Feedback", "star"], ["mail", "Mail", "inbox"], ["rules", "Rules", "cog"]]
  : [["today", "Check in", "clock"], ["mail", "Mail", "inbox"], ["tasks", "Tasks", "check"], ...ptsTab(), ["clients", "CRM", "store"], ...(S.leadsOk ? [["leads", "New leads", "bell"]] : []), ...(S.meetsOk ? [["meets", "Weekly meet", "book"]] : []), ["alerts", "Notifications", "bell"], ["myatt", "Attendance", "grid"], ["reports", "Daily reports", "receipt"], ["feedback", "Feedback", "star"]];
const VIEWS = () => ({ dash: vDash, today: vToday, tasks: vTasks, clients: vClients, interns: vInterns, calendar: vCalendar, reports: vReports, mail: vMail, rules: vRules, alerts: vAlerts, myatt: vMyAtt, college: vCollege, feedback: vFeedback, gpatt: vGpAtt, leads: vLeads, meets: vMeets, points: P.vPoints });
function draw() {
  const p = S.me.person;
  if (!TABS().some((t) => t[0] === S.tab) && S.tab !== "college") S.tab = TABS()[0][0];
  main.innerHTML = `<header class="in-top"><div class="row" style="gap:10px"><div class="brand-mark"><img src="https://scale.branditudeglobal.com/assets/img/branditude-mark.svg" alt="" width="24" height="24"></div>
      <div><b>Branditude Interns</b><div class="small muted">${esc(p ? `${p.name}${p.team ? " · " + p.team : ""}${p.group_id ? " · " + grpLabel(p.group_id) : ""}` : "Branditude team")}${isMgr() ? ` <span class="pill info">Admin</span>` : ""}</div></div></div>
      <div class="row" style="gap:4px"><button class="btn ghost sm" id="in-pw"><span class="long">Change </span>Password</button><button class="btn ghost sm" id="in-out">Sign out</button></div></header>
    <nav class="in-tabs" aria-label="Sections">${TABS().map(([k, l, i]) => `<a href="#${k}" class="${S.tab === k ? "on" : ""}" ${S.tab === k ? 'aria-current="page"' : ""}>${ico(i)}<span>${l}</span></a>`).join("")}</nav>
    <section id="in-offers"></section>
    <section id="in-pick"></section>
    <section id="in-ch"></section>
    <main class="in-body route-in" id="in-view"><div class="loading"><span class="spinner"></span></div></main>`;
  $("#in-out").onclick = () => logout().then(() => { S.me = null; signIn(); });
  $("#in-pw").onclick = () => formModal({ title: "Change password", submitLabel: "Save password",
    fields: [{ key: "pw", label: "New password (8+ characters)", type: "password", required: true }, { key: "pw2", label: "Type it again", type: "password", required: true }],
    onSave: async (v) => { if ((v.pw || "").length < 8) throw new Error("Use at least 8 characters"); if (v.pw !== v.pw2) throw new Error("The two passwords don't match");
      const { error } = await sb.auth.updateUser({ password: v.pw }); if (error) throw new Error(friendly(error)); toast("Password changed"); } });
  P.badge(); if (!isMgr()) P.strip();
  if (!isMgr()) { chBanner().catch(() => {}); pickCard().catch(() => {}); }
  repBadge().catch(() => {}); mailBadge().catch(() => {}); reqBadge().catch(() => {}); alertBadge().catch(() => {});
  VIEWS()[S.tab]().catch((e) => (view().innerHTML = empty(esc(e.message))));
}
// people added from Excel with a starting password must choose their own before using the portal
function forcePw() {
  const m = openModal(`<div class="modal-head"><h2>Set your own password</h2></div>
    <p class="muted" style="margin-top:-4px">You signed in with a starting password. Choose your own to keep your account safe. You'll use it from now on.</p>
    <form id="fp"><div class="field"><label for="fp1">New password (8+ characters)</label><input id="fp1" type="password" minlength="8" required autocomplete="new-password"></div>
      <div class="field"><label for="fp2">Type it again</label><input id="fp2" type="password" minlength="8" required autocomplete="new-password"></div>
      <p class="err" id="fp-err"></p><div class="modal-foot"><button class="btn primary">Save password</button></div></form>`);
  m.querySelector("#fp").onsubmit = async (e) => { e.preventDefault(); const a = m.querySelector("#fp1").value, b = m.querySelector("#fp2").value, err = (x) => (m.querySelector("#fp-err").textContent = x);
    if (a.length < 8) return err("Use at least 8 characters"); if (a !== b) return err("The two passwords don't match");
    if (/^admin@123$/i.test(a)) return err("Choose a password different from the starting one");
    const { error } = await sb.auth.updateUser({ password: a }); if (error) return err(friendly(error));
    await rpc("in_pw_changed").catch(() => {}); S.me.person.must_change_pw = false; closeModal(); toast("Password saved. Welcome!"); };
  // can't be closed until a password is set
  m.closest("#modal-root")?.addEventListener("click", (e) => { if (S.me?.person?.must_change_pw && e.target.matches("[data-modal-back]")) { e.stopPropagation(); e.preventDefault(); } }, true);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && S.me?.person?.must_change_pw) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}


addEventListener("hashchange", () => { const t = location.hash.slice(1).split("?")[0]; if (S.me && t && t !== S.tab) { S.tab = t; draw(); } });
const go = (t) => { location.hash = t; };
const P = makePoints({ S, rpc, isMgr, myId, nameOf, grpLabel, view, empty, todayIST, addDays, go });

/* ---------------------------------------------------------------- My tasks (admin's own): Done / Not done → next working day */
const myTasksQ = async (d) => {
  if (!S.routine) S.routine = await q(sb.from("in_routine").select("*").eq("created_by", S.uid).order("sort")).catch(() => []);
  return q(sb.from("in_agenda").select("*").eq("created_by", S.uid).eq("day", d).order("done").order("at", { nullsFirst: false }).order("created_at"));
};
const dowOf = (d) => new Date(d + "T12:00").getDay();
const blockOf = (area) => (S.routine || []).find((r) => r.area === area);
function myTaskRow(a, loose) {
  return `<div class="in-my"><div class="grow">${a.at && (!a.area || loose) ? `<b>${a.at.slice(0, 5)}</b> · ` : ""}${esc(a.title)}${loose && a.area ? ` <span class="pill" style="font-size:11px">${esc(a.area)}</span>` : ""}${a.notes ? `<div class="small muted" style="white-space:pre-wrap">${esc(a.notes)}</div>` : ""}${a.moves ? `<div class="small" style="color:#9a5b06">↪ moved ${a.moves}× · first planned ${fmtShort(a.first_day)}</div>` : ""}</div>
      <button class="btn sm in-ok" data-my="done" data-id="${a.id}">✓ Done</button><button class="btn sm in-no" data-my="no" data-id="${a.id}" title="${a.area ? "Move to the next day this block runs" : "Move to the next working day"}">✗ Not done</button><button class="btn sm ghost" data-my="del" data-id="${a.id}" aria-label="Remove">🗑</button></div>`;
}
function myTasksHtml(list, d) {
  const open = list.filter((a) => !a.done), done = list.filter((a) => a.done);
  const today = (S.routine || []).filter((r) => r.dows.includes(dowOf(d)));
  // the day's schedule: every routine block (with its subtasks, even when empty) + loose tasks, in time order
  const rows = [...today.map((b) => ({ t: b.starts, b, items: open.filter((a) => a.area === b.area) })),
    ...open.filter((a) => !today.some((b) => b.area === a.area)).map((a) => ({ t: a.at || "99", a }))].sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : 0));
  const opts = (S.routine || []).map((r) => `<option value="${esc(r.area)}" ${r.dows.includes(dowOf(d)) ? "" : "disabled"}>${esc(r.area)} · ${r.starts.slice(0, 5)}</option>`).join("");
  const body = rows.map((r) => r.b
    ? `<div class="in-block" style="margin:10px 0 4px;padding:6px 10px;border-left:3px solid #10183a;background:#f4f6fb;border-radius:6px"><div class="small"><b>${r.b.starts.slice(0, 5)}–${r.b.ends.slice(0, 5)}</b> · ${esc(r.b.area)}</div>${r.items.length ? r.items.map((a) => myTaskRow(a)).join("") : `<div class="small muted">No subtasks</div>`}</div>`
    : myTaskRow(r.a, true)).join("");
  return `<form class="my-add row" style="gap:6px;margin-bottom:8px;flex-wrap:wrap">${opts ? `<select class="my-area" style="width:auto" aria-label="Block"><option value="">No block (time below)</option>${opts}</select>` : ""}<input class="my-at" type="time" style="width:auto" aria-label="Time"><input class="my-t" placeholder="Add a task for ${d === todayIST() ? "today" : fmtShort(d)}" style="flex:1" required maxlength="200"><button class="btn">Add</button></form>
    ${body || `<p class="muted small">${done.length ? "All done for this day. 🎉" : "No tasks for this day."}</p>`}
    ${done.length ? `<details class="small" style="margin-top:6px" ${open.length ? "" : "open"}><summary>${done.length} done</summary>${done.map((a) => `<div class="in-my done"><span class="grow">✓ ${a.area ? esc(a.area) + " · " : a.at ? a.at.slice(0, 5) + " · " : ""}${esc(a.title)}</span><button class="btn sm ghost" data-my="undo" data-id="${a.id}">Undo</button></div>`).join("")}</details>` : ""}`;
}
function wireMyTasks(box, d, again) {
  const f = $(".my-add", box); if (f) f.onsubmit = async (e) => { e.preventDefault(); try { const ar = $(".my-area", f)?.value || "", b = blockOf(ar); await q(sb.from("in_agenda").insert({ day: d, at: $(".my-at", f).value || (b ? b.starts : null), title: $(".my-t", f).value.trim(), ...(ar ? { area: ar } : {}) })); again(); } catch (x) { toast(x.message, "error"); } };
  $$("[data-my]", box).forEach((b) => (b.onclick = async () => { b.disabled = true; const id = b.dataset.id, a = b.dataset.my;
    try {
      if (a === "done") { await rpc("in_agenda_mark", { p_id: id, p_done: true }); toast("Done ✓"); }
      if (a === "no") { const r = await rpc("in_agenda_mark", { p_id: id, p_done: false }); toast(`Moved to ${new Date(r.day + "T12:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}`); }
      if (a === "undo") await q(sb.from("in_agenda").update({ done: false, done_at: null }).eq("id", id));
      if (a === "del") await q(sb.from("in_agenda").delete().eq("id", id));
      again();
    } catch (x) { toast(x.message, "error"); b.disabled = false; } }));
}

/* ---------------------------------------------------------------- Admin dashboard */
async function vDash() {
  const el = view(), d = todayIST();
  const [sum, board, att, meets, agenda, interns] = await Promise.all([rpc("in_task_summary"), rpc("in_client_board", { p_month: d.slice(0, 7) + "-01" }),
    q(sb.from("in_attendance").select("person_id,check_in,late,late_min,mode").eq("day", d)),
    q(sb.from("in_meetings").select("*").gte("starts_at", d + "T00:00:00+05:30").lte("starts_at", d + "T23:59:59+05:30").neq("status", "cancelled").order("starts_at")),
    rpc("in_agenda_carry").then(() => myTasksQ(d)), q(sb.from("in_people").select("id").eq("status", "active").eq("role", "intern"))]);
  if (S.pts) await P.load();
  const top = S.pts?.on ? await P.board(d.slice(0, 7)) : null;
  const box = (k, l, n, cls = "") => `<button class="card in-kpi ${cls}" data-go-kind="${k}"><span class="small muted">${l}</span><b>${n}</b></button>`;
  el.innerHTML = `<div id="dh-ch"></div>${P.weekCard()}<div class="in-kpis">${box("", "Total tasks", sum.total)}${box("pending", "Pending", sum.pending, "warn")}${box("in_progress", "In progress", sum.in_progress, "info")}${box("completed", "Completed", sum.completed, "good")}${box("overdue", "Overdue", sum.overdue, "bad")}</div>
    <div class="in-dash">
      <div class="card"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Top interns this month</h3><button class="btn sm ghost" data-go="interns?board">Full leaderboard</button></div>
        <p class="small muted" style="margin:2px 0 8px">${top ? "Ranked by points from approved tasks" : "Ranked by clients who continued with Branditude"}</p>
        ${top ? top.slice(0, 5).map((r) => `<div class="in-rank-s"><span class="in-pos">${P.medal(r)}</span><div class="grow"><b>${esc(r.name)}</b><div class="small muted">${r.tasks} ${r.tasks === 1 ? "task" : "tasks"} approved${r.extra ? ` · ${r.extra} extra` : ""}</div></div><b class="in-pts">${r.points}</b></div>`).join("") : board.length ? board.slice(0, 5).map((r, i) => `<div class="in-rank-s"><span class="in-pos">${["🥇", "🥈", "🥉"][i] || i + 1}</span><div class="grow"><b>${esc(r.name)}</b><div class="small muted">${r.group_no ? "Group " + r.group_no + " · " : ""}${r.clients} clients${r.target ? ` · target ${r.target}` : ""}</div></div><b class="in-pts">${r.continued}</b></div>`).join("") : `<p class="muted small">No interns yet.</p>`}</div>
      <div class="card"><h3 style="margin:0 0 8px">Today</h3>
        <div class="in-today"><div><b>${sum.today.given}</b><span>tasks given</span></div><div><b>${sum.today.completed}</b><span>completed</span></div><div><b>${sum.today.due}</b><span>due today</span></div>
          <div><b>${att.filter((a) => a.check_in).length}/${interns.length}</b><span>checked in</span></div><div><b>${att.filter((a) => a.late).length}</b><span>late</span></div></div>
        <h4 style="margin:14px 0 6px">Meetings</h4>${meets.length ? meets.map((m) => `<div class="small" style="padding:3px 0">${tIST(m.starts_at)} · <b>${esc(m.title)}</b>${m.with_name ? " with " + esc(m.with_name) : ""}${m.status !== "scheduled" ? ` <span class="pill warn">${esc(m.status.replace(/_/g, " "))}</span>` : ""}</div>`).join("") : `<p class="small muted">No meetings today.</p>`}
        <h4 style="margin:12px 0 6px">My tasks today</h4><div id="dh-my">${myTasksHtml(agenda, d)}</div></div></div>
    <div class="card" style="margin-top:14px"><div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px"><h3 style="margin:0">Tasks by group</h3><button class="btn sm primary" id="dh-new">${ico("plus")} Assign task</button></div>
      <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Group</th><th class="num">Total</th><th class="num">Pending</th><th class="num">In progress</th><th class="num">Completed</th><th class="num">Overdue</th></tr></thead><tbody>
      ${sum.groups.map((g) => `<tr><td><b>${g.no ? "Group " + g.no : "No group"}</b>${g.name ? ` <span class="muted small">${esc(g.name)}</span>` : ""}</td><td class="num">${g.total}</td><td class="num">${g.pending}</td><td class="num">${g.in_progress}</td><td class="num">${g.completed}</td><td class="num" style="${g.overdue ? "color:var(--bad);font-weight:700" : ""}">${g.overdue}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No tasks yet.</td></tr>`}</tbody></table></div></div>`;
  $$("[data-go-kind]", el).forEach((b) => (b.onclick = () => { S.tasksView = "all"; S.taskKind = b.dataset.goKind; go("tasks"); }));
  $$("[data-go]", el).forEach((b) => (b.onclick = () => { if (b.dataset.go.endsWith("?board")) { if (top) return go("points"); S.iv = "board"; } go(b.dataset.go.split("?")[0]); }));
  chAdmin().catch(() => {});
  const myBox = $("#dh-my"), myAgain = async () => { myBox.innerHTML = myTasksHtml(await myTasksQ(d), d); wireMyTasks(myBox, d, myAgain); }; wireMyTasks(myBox, d, myAgain);
  $("#dh-new").onclick = () => newTask();
}

/* ---------------------------------------------------------------- Check in / out (on-time rule) + daily report */
const where = () => new Promise((ok) => { if (!navigator.geolocation) return ok(null);
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }); });
async function vToday() {
  const el = view(), p = S.me.person;
  if (!p) { el.innerHTML = empty("Team logins don't check in. Add yourself in Interns as a mentor if you want to."); return; }
  const [me, rules, tasks] = await Promise.all([rpc("in_me"), rpc("in_rules"), q(sb.from("in_tasks").select("*").eq("person_id", p.id).neq("status", "done").order("due_date", { ascending: true, nullsFirst: false }).limit(20))]);
  S.me = me; const a = me.today, r = me.report || {};
  const by = rules.shift_start ? (() => { const [h, m] = rules.shift_start.split(":").map(Number), t = h * 60 + m + (+rules.grace || 0); return `${((Math.floor(t / 60) + 11) % 12) + 1}:${String(t % 60).padStart(2, "0")} ${t >= 720 ? "PM" : "AM"}`; })() : "";
  const state = !a ? "in" : !a.check_out ? "out" : "done";
  el.innerHTML = `<div id="td-meet"></div>${P.weekCard()}<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
    <div class="card in-check ${state}"><div class="small muted">${new Date().toLocaleDateString("en-IN", { timeZone: IST, weekday: "long", day: "numeric", month: "long" })}</div>
      <h2 style="margin:6px 0">${state === "in" ? `Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${esc(p.name.split(" ")[0])}` : state === "out" ? `Checked in at ${tIST(a.check_in)}` : `Done for today · ${hrs(a).toFixed(1)} h`}</h2>
      ${a ? `<p style="margin:0"><span class="pill ${a.late ? "bad" : "good"}">${a.late ? `Late by ${a.late_min} min` : "On time ✓"}</span></p>` : by ? `<p class="muted" style="margin:0">Check in by <b>${by}</b> to be on time${rules.geo_on ? " · office check-in uses your location" : ""}.</p>` : ""}
      ${state === "done" ? `<p class="muted">In ${tIST(a.check_in)} · Out ${tIST(a.check_out)}</p>` : `
      ${state === "in" ? `<div class="seg" role="group" aria-label="Where are you working"><button type="button" data-mode="office" aria-pressed="true">Office</button><button type="button" data-mode="remote" aria-pressed="false">Remote</button></div>` : `<p class="muted" style="margin:0 0 8px">${a.mode === "remote" ? "Working remotely" : "At the office"} · ${hrs({ check_in: a.check_in, check_out: new Date().toISOString() }).toFixed(1)} h so far</p>`}
      <button class="btn primary in-big" id="chk">${state === "in" ? "Check in" : "Check out"}</button>`}</div>
    <div class="card"><h3 style="margin-top:0">Daily report ${r.id ? `<span class="pill ${RSTAT[r.status || "pending"][1]}">${RSTAT[r.status || "pending"][0]}</span>` : ""}</h3>
      <form id="rep"><div class="field"><label for="rp-d">What did you do today?</label><textarea id="rp-d" rows="4" required placeholder="Called 12 cafés, booked 2 demos…">${esc(r.done || "")}</textarea></div>
        <div class="field"><label for="rp-n">Plan for tomorrow</label><textarea id="rp-n" rows="2">${esc(r.next || "")}</textarea></div>
        <div class="fields"><div class="field"><label for="rp-b">Anything stuck?</label><input id="rp-b" value="${esc(r.blockers || "")}"></div>
        <div class="field"><label for="rp-h">Hours worked</label><input id="rp-h" type="number" min="0" max="16" step="0.5" value="${r.hours ?? (a ? Math.round(hrs({ check_in: a.check_in, check_out: a.check_out || new Date().toISOString() }) * 2) / 2 : "")}"></div></div>
        <button class="btn">${r.id ? "Update report" : "Send report"}</button></form>
      ${r.comment ? `<p class="small" style="margin-top:8px;${r.status === "returned" ? "color:var(--bad)" : ""}"><b>Mentor:</b> ${esc(r.comment)}${r.status === "returned" ? " Edit your report and send it again." : ""}</p>` : ""}</div></div>
    <h3 style="margin:18px 0 8px">My open tasks</h3>${tasks.length ? taskCards(tasks, "mine") : empty("No open tasks. Nice!")}`;
  if (S.meetsOk && !isMgr()) meetNext().then((h) => { if ($("#td-meet")) $("#td-meet").innerHTML = h; }).catch(() => {});
  let mode = "office";
  $$("[data-mode]", el).forEach((b) => (b.onclick = () => { mode = b.dataset.mode; $$("[data-mode]", el).forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  $("#chk") && ($("#chk").onclick = async (e) => { const b = e.target; b.disabled = true; b.textContent = "Getting location…";
    try { const loc = state === "in" && mode === "remote" ? null : await where();
      const r2 = await rpc("in_check", { p_mode: mode, p_note: "", p_lat: loc?.lat ?? null, p_lng: loc?.lng ?? null });
      toast(r2.check_out ? "Checked out. See you tomorrow!" : r2.late ? `Checked in · ${r2.late_min} min late` : "Checked in on time. Have a great day!"); vToday();
    } catch (x) { toast(x.message, "error"); b.disabled = false; b.textContent = state === "in" ? "Check in" : "Check out"; } });
  $("#rep").onsubmit = async (e) => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true;
    try { await rpc("in_report_save", { p: { done: $("#rp-d").value, next: $("#rp-n").value, blockers: $("#rp-b").value, hours: $("#rp-h").value } }); toast("Report sent for approval"); vToday(); } catch (x) { toast(x.message, "error"); b.disabled = false; } };
  hydrateFiles(el);
}

/* ---------------------------------------------------------------- Tasks */
const urlCache = {};
async function signed(path) { if (urlCache[path]) return urlCache[path]; const { data } = await sb.storage.from("interns").createSignedUrl(path, 3600); return (urlCache[path] = data?.signedUrl || ""); }
function taskCard(t, view, subs = []) {
  const mine = t.person_id === myId(), sent = t.created_by === S.uid, k = kindOf(t), canReview = t.status === "review" && (isMgr() || sent);
  return `<article class="card in-task st-${t.status} k-${k}"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start">
      <div><b>${esc(t.title)}</b><div class="small muted">${view !== "mine" ? `For ${esc(nameOf(t.person_id))} · ` : ""}${t.group_id ? esc(grpLabel(t.group_id)) + " · " : ""}${t.start_date ? `start ${fmtShort(t.start_date)} · ` : ""}${t.due_date ? `due ${fmtShort(t.due_date)}` : "no deadline"}${t.delays > 0 && t.status !== "done" ? ` · <b style="color:#b42318">delayed ${t.delays} day${t.delays > 1 ? "s" : ""} (was due ${fmtShort(t.first_due)})</b>` : ""}${P.label(t)}</div></div>
      <div class="row" style="gap:6px">${PRI[t.priority][1] && t.priority !== "normal" ? `<span class="pill ${PRI[t.priority][1]}">${PRI[t.priority][0]}</span>` : ""}${t.hidden && t.start_date > todayIST() ? `<span class="pill" title="Interns see this task only from ${fmtShort(t.start_date)}">🙈 Hidden till ${fmtShort(t.start_date)}</span>` : ""}<span class="pill ${KIND[k][1]}">${KIND[k][0]}</span></div></div>
    ${t.details ? `<p class="small" style="white-space:pre-wrap;margin:8px 0 0">${esc(t.details)}</p>` : ""}
    ${t.transcript ? `<details class="small" style="margin-top:6px"><summary>Voice note transcript</summary><p style="white-space:pre-wrap;margin:4px 0 0">${esc(t.transcript)}</p></details>` : ""}
    ${(t.files || []).length ? `<div class="in-files" data-files='${esc(JSON.stringify(t.files))}'></div>` : ""}
    ${t.proof_needed ? `<p class="small" style="margin:8px 0 0">📸 Attach <b>${t.proof_needed}</b> screenshot${t.proof_needed > 1 ? "s" : ""} when you submit${(t.proof || []).length ? ` · ${t.proof.length} attached` : ""}</p>` : ""}
    ${(t.proof || []).length ? `<div class="in-files" data-files='${esc(JSON.stringify(t.proof))}'></div>` : ""}
    ${t.ref_link ? `<p class="small" style="margin:8px 0 0">🔗 <a href="${esc(hrefOf(t.ref_link))}" target="_blank" rel="noopener">${esc(t.ref_link.slice(0, 70))}</a></p>` : ""}
    ${t.cred_email || t.cred_password ? `<div class="in-cred small">🔐 <span>Login for this task:</span> ${t.cred_email ? `<b>${esc(t.cred_email)}</b> <button class="btn sm ghost" data-copy="${esc(t.cred_email)}">Copy</button>` : ""}${t.cred_password ? ` <span class="in-pwd" data-pw="${esc(t.cred_password)}">••••••</span> <button class="btn sm ghost" data-showpw>Show</button> <button class="btn sm ghost" data-copy="${esc(t.cred_password)}">Copy</button>` : ""}</div>` : ""}
    ${t.link || t.note ? `<p class="small" style="margin:8px 0 0"><b>Work:</b> ${t.link ? `<a href="${esc(hrefOf(t.link))}" target="_blank" rel="noopener">${esc(t.link.slice(0, 60))}</a> ` : ""}${esc(t.note || "")}</p>` : ""}
    ${t.feedback ? `<p class="small" style="margin:6px 0 0"><b>Feedback:</b> ${esc(t.feedback)}</p>` : ""}
    ${subs.length ? `<div class="in-subs"><div class="small muted">Subtasks</div>${subs.map((x) => `<div class="in-sub"><span class="pill ${KIND[kindOf(x)][1]}">${KIND[kindOf(x)][0]}</span> <b>${esc(x.title)}</b> <span class="small muted">· ${esc(nameOf(x.person_id))}${x.due_date ? " · due " + fmtShort(x.due_date) : ""}</span>
      ${x.person_id === myId() && x.status !== "done" ? ` <label class="check small" style="display:inline-flex"><input type="checkbox" data-work="${x.id}" ${x.status === "doing" ? "checked" : ""}> Working on it</label>` : ""}</div>`).join("")}</div>` : ""}
    <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap;align-items:center">
      ${mine && (t.status === "todo" || t.status === "doing") ? `<label class="check in-work"><input type="checkbox" data-work="${t.id}" ${t.status === "doing" ? "checked" : ""}> <b>I'm working on this</b></label>` : ""}
      ${mine && (t.status === "doing" || t.status === "todo") ? `<button class="btn sm primary" data-tk="submit" data-id="${t.id}">Submit work</button>` : ""}
      ${mine && t.status === "review" ? `<span class="small muted">Waiting for review</span>` : ""}
      ${canReview ? `<button class="btn sm primary" data-tk="approve" data-id="${t.id}">Approve</button><button class="btn sm" data-tk="redo" data-id="${t.id}">Send back</button>` : ""}
      ${isMgr() && !t.parent_id && t.status !== "done" ? `<button class="btn sm ghost" data-tk="sub" data-id="${t.id}">+ Subtask</button>` : ""}
      ${isMgr() && S.pts && t.status !== "done" ? `<button class="btn sm ghost" data-tk="worth" data-id="${t.id}">Points</button>` : ""}
      ${isMgr() && t.status !== "done" ? `<button class="btn sm ghost" data-tk="del" data-id="${t.id}">Delete</button>` : ""}</div></article>`;
}
function taskCards(list, view, all = list) {
  const top = list.filter((t) => !t.parent_id || !all.some((p) => p.id === t.parent_id));
  return `<div class="in-tasks">${top.map((t) => taskCard(t, view, all.filter((x) => x.parent_id === t.id))).join("")}</div>`;
}
async function hydrateFiles(root) {
  for (const box of $$(".in-files", root)) { const files = JSON.parse(box.dataset.files || "[]");
    box.innerHTML = (await Promise.all(files.map(async (f) => { const u = await signed(f.path); if (!u) return "";
      return f.kind === "photo" ? `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Photo" loading="lazy"></a>` : `<audio controls preload="none" src="${esc(u)}"></audio>`; }))).join(""); }
}
// admin: interns down the side, days across, each cell = that intern's tasks for the day (Delayed in red)
async function vTaskBoard(el) {
  const wk = S.boardWeek || (() => { const t = todayIST(), d = new Date(t + "T12:00").getDay(); return addDays(t, d === 0 ? -6 : 1 - d); })(), days = Array.from({ length: 7 }, (_, i) => addDays(wk, i));
  const list = await q(sb.from("in_tasks").select("id,person_id,title,status,due_date,start_date,delays,first_due,hidden,parent_id").or(`and(due_date.gte.${days[0]},due_date.lte.${days[6]}),and(due_date.is.null,start_date.gte.${days[0]},start_date.lte.${days[6]})`).limit(2000));
  const people = S.people.filter((p) => p.role !== "mentor").sort((a, b) => a.name.localeCompare(b.name)), dayOf = (t) => t.due_date || t.start_date;
  const col = (t) => t.status === "done" ? "#e7f6ec" : t.status === "review" ? "#e8f0fe" : t.delays > 0 ? "#fde8e8" : "#fff8ec";
  const cell = (pid, d) => list.filter((t) => t.person_id === pid && dayOf(t) === d).map((t) => `<div class="small" style="background:${col(t)};border-radius:6px;padding:3px 6px;margin:2px 0" title="${esc(t.title)}">${t.status === "done" ? "✓ " : t.status === "review" ? "⏳ " : t.delays > 0 ? `⚠️ +${t.delays}d ` : ""}${esc(t.title.slice(0, 48))}</div>`).join("");
  const tot = (d) => { const x = list.filter((t) => dayOf(t) === d); return `${x.filter((t) => t.status === "done").length}/${x.length}`; };
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px"><div class="row" style="gap:6px"><button class="btn sm" data-tv="all">‹ Back to tasks</button></div>
      <div class="row" style="gap:6px"><button class="btn sm" data-bw="-7">‹</button><b>Week of ${fmtShort(days[0])}</b><button class="btn sm" data-bw="7">›</button>${S.boardWeek ? `<button class="btn sm ghost" data-bw="0">This week</button>` : ""}</div></div>
    <p class="small muted" style="margin:0 0 8px">✓ done · ⏳ submitted, waiting for review · ⚠️ delayed (moved from an earlier day) · yellow = pending. Tasks not finished on their day move to the next day by themselves.</p>
    <div class="table-wrap" style="overflow:auto"><table style="min-width:900px"><thead><tr><th>Intern</th>${days.map((d) => `<th class="${d === todayIST() ? "today" : ""}">${WD[new Date(d + "T12:00").getDay()]} ${+d.slice(8)}<div class="small muted">${tot(d)} done</div></th>`).join("")}</tr></thead>
      <tbody>${people.map((p) => `<tr><td><b>${esc(p.name)}</b>${list.some((t) => t.person_id === p.id && t.delays > 0 && t.status !== "done" && t.status !== "review") ? ' <span class="pill bad">Delayed</span>' : ""}</td>${days.map((d) => `<td style="vertical-align:top">${cell(p.id, d)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $$("[data-tv]", el).forEach((b) => (b.onclick = () => { S.tasksView = b.dataset.tv; vTasks(); }));
  $$("[data-bw]", el).forEach((b) => (b.onclick = () => { S.boardWeek = +b.dataset.bw ? addDays(wk, +b.dataset.bw) : null; vTasks(); }));
}
async function vTasks() {
  const el = view(), v = S.tasksView === "mine" && !myId() ? "all" : S.tasksView, kf = S.taskKind, gf = S.taskGroup || "";
  if (v === "my") return vMyOwn(el);
  if (v === "board") return vTaskBoard(el);
  let qy = sb.from("in_tasks").select("*").order("created_at", { ascending: false }).limit(500);
  if (v === "mine") qy = qy.eq("person_id", myId());
  if (v === "sent") qy = qy.eq("created_by", S.uid);
  if (v === "review") qy = qy.eq("status", "review");
  if (gf) qy = qy.eq("group_id", gf);
  const list = await q(qy), shown = kf ? list.filter((t) => kindOf(t) === kf) : list.filter((t) => t.status !== "done"), done = kf ? [] : list.filter((t) => t.status === "done");
  const cnt = (k) => list.filter((t) => kindOf(t) === k).length;
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <div class="seg" role="group" aria-label="Which tasks">${[["mine", "For me"], ...(isMgr() ? [["my", "My own tasks"], ["all", "All tasks"], ["board", "By intern & day"], ["review", "To review"]] : []), ["sent", "Sent by me"]].filter(([k]) => k !== "mine" || myId()).map(([k, l]) => `<button type="button" data-tv="${k}" aria-pressed="${v === k}">${l}</button>`).join("")}</div>
      <div class="row" style="gap:8px">${isMgr() ? `<button class="btn" id="tk-groups">Groups</button>` : ""}<button class="btn primary" id="tk-new">${ico("plus")} ${isMgr() ? "Assign task" : "New task"}</button></div></div>
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px"><div class="chips">${[["", "Open"], ...Object.entries(KIND).map(([k, [l]]) => [k, `${l} ${cnt(k)}`])].map(([k, l]) => `<button type="button" class="chip" data-kf="${k}" aria-pressed="${kf === k}">${l}</button>`).join("")}</div>
      ${isMgr() && S.groups.length ? `<select id="tk-g" style="width:auto" aria-label="Group"><option value="">All groups</option>${S.groups.map((g) => `<option value="${g.id}" ${gf === g.id ? "selected" : ""}>${esc(grpLabel(g.id))}</option>`).join("")}</select>` : ""}</div>
    ${shown.length ? taskCards(shown, v, list) : empty(v === "review" ? "Nothing waiting for review." : "No tasks here.")}
    ${done.length ? `<details style="margin-top:14px"><summary class="small">${done.length} completed</summary>${taskCards(done, v, list)}</details>` : ""}`;
  $$("[data-tv]", el).forEach((b) => (b.onclick = () => { S.tasksView = b.dataset.tv; vTasks(); }));
  $$("[data-kf]", el).forEach((b) => (b.onclick = () => { S.taskKind = b.dataset.kf; vTasks(); }));
  $("#tk-g") && ($("#tk-g").onchange = (e) => { S.taskGroup = e.target.value; vTasks(); });
  $("#tk-new").onclick = () => newTask();
  $("#tk-groups") && ($("#tk-groups").onclick = groupsForm);
  hydrateFiles(el);
}

// admin's own tasks inside the Tasks tab: today + the next days
async function vMyOwn(el) {
  const d = todayIST(); await rpc("in_agenda_carry").catch(() => 0);
  const later = await q(sb.from("in_agenda").select("*").eq("created_by", S.uid).gt("day", d).eq("done", false).order("day").order("at", { nullsFirst: false }).limit(100));
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px"><div class="seg" role="group">${[["mine", "For me"], ["my", "My own tasks"], ["all", "All tasks"], ["review", "To review"], ["sent", "Sent by me"]].filter(([k]) => k !== "mine" || myId()).map(([k, l]) => `<button type="button" data-tv="${k}" aria-pressed="${k === "my"}">${l}</button>`).join("")}</div>
      <button class="btn" data-go-cal>Open Calendar</button></div>
    <div class="card"><h3 style="margin:0 0 2px">Today</h3><p class="small muted" style="margin:0 0 8px">✓ Done, or ✗ Not done to move it to the next working day. The same list is in Calendar and on the Dashboard.</p><div id="my-today"></div></div>
    <div class="card" style="margin-top:12px"><h3 style="margin:0 0 8px">Coming up</h3>${later.length ? later.map((a) => `<div class="in-my"><span class="small muted" style="width:86px">${new Date(a.day + "T12:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</span><span class="grow">${a.at ? a.at.slice(0, 5) + " · " : ""}${esc(a.title)}${a.moves ? ` <span class="small" style="color:#9a5b06">↪ moved ${a.moves}×</span>` : ""}</span></div>`).join("") : `<p class="small muted">Nothing planned for the coming days. Add tasks for another day in Calendar.</p>`}</div>`;
  const box = $("#my-today"), again = async () => { box.innerHTML = myTasksHtml(await myTasksQ(d), d); wireMyTasks(box, d, again); }; await again();
  $$("[data-tv]", el).forEach((b) => (b.onclick = () => { S.tasksView = b.dataset.tv; vTasks(); }));
  $("[data-go-cal]", el).onclick = () => go("calendar");
}
// assign a task: to people and/or a whole group; title, description, voice note with transcript, photos, link, login details, start & deadline
function newTask(pre = {}) {
  S.files = []; let transcript = "";
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, mgr = isMgr(), sub = pre.parent;
  const people = S.people.filter((p) => !sub || p.role !== "mentor" || true);
  const m = openModal(`<div class="modal-head"><h2>${sub ? "Subtask of “" + esc(sub.title) + "”" : mgr ? "Assign task" : "New task"}</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="nt">${mgr && !sub && S.groups.length ? `<div class="field"><label>To a group</label><div class="chips" id="nt-grp">${S.groups.map((g) => `<button type="button" class="chip" data-g="${g.id}" aria-pressed="false">${esc(grpLabel(g.id))}</button>`).join("")}</div><span class="small muted">Everyone in the group gets the task. You can also pick people below.</span></div>` : ""}
      <div class="field"><label>${sub ? "Intern (one)" : "To people"}</label><div class="chips" id="nt-for" ${sub ? 'data-one="1"' : ""}>${people.map((p) => `<button type="button" class="chip" data-p="${p.id}" aria-pressed="${pre.to === p.id}">${esc(p.name)}${p.id === myId() ? " (me)" : ""}</button>`).join("")}</div></div>
      <div class="field"><label for="nt-t">Task name</label><input id="nt-t" required maxlength="160" placeholder="What needs to be done?"></div>
      <div class="field"><label for="nt-d">Description</label><textarea id="nt-d" rows="3"></textarea></div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <button type="button" class="btn" id="nt-rec">🎙️ Record voice note</button>${SR ? `<select id="nt-lang" style="width:auto" aria-label="Voice language"><option value="en-IN">English</option><option value="hi-IN">Hindi</option><option value="mr-IN">Marathi</option></select>` : ""}
        <label class="btn" for="nt-ph">🖼️ Add images</label><input id="nt-ph" type="file" accept="image/*" multiple hidden></div>
      <div id="nt-live" class="small muted"></div>
      <div class="field" id="nt-trw" hidden><label for="nt-tr">Voice note transcript</label><textarea id="nt-tr" rows="3"></textarea></div>
      <div id="nt-att" class="in-att"></div>
      <div class="fields"><div class="field"><label for="nt-start">Start date</label><input id="nt-start" type="date" value="${todayIST()}"></div><div class="field"><label for="nt-due">Deadline</label><input id="nt-due" type="date"></div>
        ${mgr ? `<label class="check" id="nt-hidw" style="grid-column:1/-1" hidden><input type="checkbox" id="nt-hid"> <span>🙈 Hide until the start date: interns see it (and get the WhatsApp) only on that day</span></label>` : ""}
        <div class="field"><label for="nt-pr">Priority</label><select id="nt-pr"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></div>
        <div class="field"><label for="nt-proof">Screenshots needed to submit</label><input id="nt-proof" type="number" min="0" max="10" value="0"></div>
        ${mgr ? `<div class="field"><label for="nt-pts">Points</label><input id="nt-pts" type="number" min="0" max="1000" value="${S.pts ? 1 : 10}">${S.pts ? `<span class="small muted">1 for a regular task, 20 to 30 for extra work</span>` : ""}</div>` : ""}
        <div class="field" style="grid-column:1/-1"><label for="nt-link">Link (optional)</label><input id="nt-link" placeholder="https://drive.google.com/…"></div>
        ${mgr ? `<div class="field"><label for="nt-ce">Login email / ID (optional)</label><input id="nt-ce" autocomplete="off"></div><div class="field"><label for="nt-cp">Login password (optional)</label><input id="nt-cp" autocomplete="off"></div>` : ""}</div>
      ${mgr ? `<p class="small muted" style="margin-top:-4px">Login details are shown only to the people this task goes to and to admins.</p>` : ""}
      <p class="err" id="nt-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="nt-go">${mgr ? "Assign task" : "Send task"}</button></div></form>`, { wide: true });
  const g = (s) => m.querySelector(s), err = (x) => (g("#nt-err").textContent = x);
  const hidSync = () => { const w = g("#nt-hidw"); if (w) { const fut = g("#nt-start").value > todayIST(); w.hidden = !fut; if (!fut) g("#nt-hid").checked = false; } };
  g("#nt-start").addEventListener("input", hidSync); g("#nt-start").addEventListener("change", hidSync); hidSync();
  $$("#nt-for .chip", m).forEach((c) => (c.onclick = () => { const on = c.getAttribute("aria-pressed") !== "true"; if (sub && on) $$("#nt-for .chip", m).forEach((x) => x.setAttribute("aria-pressed", "false")); c.setAttribute("aria-pressed", on); }));
  $$("#nt-grp .chip", m).forEach((c) => (c.onclick = () => { $$("#nt-grp .chip", m).forEach((x) => x !== c && x.setAttribute("aria-pressed", "false")); c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true"); }));
  g("#nt-ph").onchange = async (e) => { for (const f of [...e.target.files].slice(0, 10 - S.files.length)) { try { S.files.push({ kind: "photo", blob: await shrink(f), name: f.name }); } catch { err("Couldn't read " + f.name); } } e.target.value = ""; drawAtt(m); };
  // voice note: records audio and writes the transcript at the same time
  let mr = null, chunks = [], rec = null;
  g("#nt-rec").onclick = async () => {
    if (mr) { mr.stop(); rec?.stop(); return; }
    try { const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || "";
      mr = new MediaRecorder(stream, type ? { mimeType: type } : {}); chunks = []; const t0 = Date.now();
      mr.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
      mr.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const base = (mr.mimeType || type || "audio/webm").split(";")[0];
        S.files.push({ kind: "voice", blob: new Blob(chunks, { type: base }), name: `Voice note ${Math.round((Date.now() - t0) / 1000)}s` }); mr = null; g("#nt-rec").innerHTML = "🎙️ Record voice note"; g("#nt-live").textContent = ""; drawAtt(m); };
      mr.start(); g("#nt-rec").innerHTML = "■ Stop recording"; g("#nt-live").textContent = SR ? "Recording… the transcript is written below as you speak." : "Recording…";
      if (SR) { rec = new SR(); rec.lang = g("#nt-lang")?.value || "en-IN"; rec.interimResults = true; rec.continuous = true; const base = transcript ? transcript + " " : "";
        rec.onresult = (ev) => { transcript = (base + [...ev.results].map((r) => r[0].transcript).join(" ")).trim(); g("#nt-trw").hidden = false; g("#nt-tr").value = transcript; if (!g("#nt-t").value) g("#nt-t").value = transcript.slice(0, 80).replace(/\s\S*$/, ""); };
        rec.onerror = () => {}; rec.onend = () => { rec = null; }; rec.start(); }
      setTimeout(() => mr && mr.state === "recording" && (mr.stop(), rec?.stop()), 180000);
    } catch { err("Allow the microphone to record a voice note"); }
  };
  g("#nt").onsubmit = async (e) => { e.preventDefault(); err("");
    const to = $$("#nt-for .chip[aria-pressed=true]", m).map((c) => c.dataset.p), grp = $$("#nt-grp .chip[aria-pressed=true]", m).map((c) => c.dataset.g)[0] || "";
    if (!to.length && !grp) return err(sub ? "Choose the intern for this subtask" : "Choose a group or people");
    const btn = g("#nt-go"); btn.disabled = true; btn.textContent = "Sending…";
    try { const files = [];
      for (const f of S.files) { const ext = f.kind === "photo" ? "jpg" : (f.blob.type.split("/")[1] || "webm").replace("mpeg", "mp3");
        const path = `${S.uid}/${crypto.randomUUID()}.${ext}`;
        const { error } = await sb.storage.from("interns").upload(path, f.blob, { contentType: f.kind === "photo" ? "image/jpeg" : f.blob.type, upsert: false });
        if (error) throw new Error("Upload failed: " + error.message); files.push({ kind: f.kind, path, name: f.name }); }
      const n = await rpc("in_task_create", { p_people: to, p: { title: g("#nt-t").value, details: g("#nt-d").value, start_date: g("#nt-start").value, due_date: g("#nt-due").value, priority: g("#nt-pr").value, proof_needed: g("#nt-proof")?.value || 0,
        points: g("#nt-pts")?.value, ...(S.pts ? { worth: g("#nt-pts")?.value } : {}), files, group_id: grp, parent_id: sub?.id || "", transcript: g("#nt-tr").value, hidden: !!g("#nt-hid")?.checked, ref_link: g("#nt-link").value.trim(), cred_email: g("#nt-ce")?.value.trim() || "", cred_password: g("#nt-cp")?.value || "" } });
      const hid = !!g("#nt-hid")?.checked, sd = g("#nt-start").value;
      closeModal(); toast(hid ? `Task saved for ${n} ${n === 1 ? "person" : "people"}, hidden till ${fmtShort(sd)}. They see it and get WhatsApp that morning.` : `Task sent to ${n} ${n === 1 ? "person" : "people"}. They get a WhatsApp message.`); redraw();
    } catch (x) { err(x.message); btn.disabled = false; btn.textContent = mgr ? "Assign task" : "Send task"; } };
}
function drawAtt(m) {
  const box = m.querySelector("#nt-att");
  box.innerHTML = S.files.map((f, i) => `<div class="in-att-i">${f.kind === "photo" ? `<img src="${URL.createObjectURL(f.blob)}" alt="">` : `<audio controls src="${URL.createObjectURL(f.blob)}"></audio>`}<button type="button" class="btn sm ghost" data-rm="${i}" aria-label="Remove">✕</button></div>`).join("");
  $$("[data-rm]", box).forEach((b) => (b.onclick = () => { S.files.splice(+b.dataset.rm, 1); drawAtt(m); }));
}
// submit a task that needs screenshots: pick photos, upload to the intern's own folder, then submit with them
function submitProof(t, done) {
  const n = t.proof_needed, m = openModal(`<form class="form"><h3 style="margin-top:0">Submit your work</h3>
    <p class="small">Attach <b>${n}</b> screenshot${n > 1 ? "s" : ""} (one per review / item).</p>
    <div class="field"><label for="pf-f">Screenshots</label><input id="pf-f" type="file" accept="image/*" multiple required></div>
    <div class="field"><label for="pf-n">Note (optional)</label><textarea id="pf-n"></textarea></div><p class="small muted" id="pf-e"></p>
    <div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit" id="pf-go">Submit</button></div></form>`);
  const f = m.querySelector("form"); f.onsubmit = async (e) => { e.preventDefault(); const files = [...f.querySelector("#pf-f").files].slice(0, 10), er = f.querySelector("#pf-e"), go = f.querySelector("#pf-go");
    if (files.length < n) { er.textContent = `Please attach at least ${n} screenshot${n > 1 ? "s" : ""}.`; return; }
    go.disabled = true; go.textContent = "Uploading…";
    try { const proof = [];
      for (const file of files) { const path = `${S.uid}/${crypto.randomUUID()}.jpg`;
        const { error } = await sb.storage.from("interns").upload(path, await shrink(file), { contentType: "image/jpeg", upsert: false });
        if (error) throw new Error("Upload failed: " + error.message); proof.push({ kind: "photo", path, name: file.name }); }
      await rpc("in_task_move", { p_task: t.id, p_status: "review", p_link: "", p_note: f.querySelector("#pf-n").value || "", p_proof: proof });
      closeModal(); toast("Submitted for review"); done(); } catch (x) { er.textContent = x.message; go.disabled = false; go.textContent = "Submit"; } };
}
async function shrink(file, max = 1600) {
  const img = await createImageBitmap(file); const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
}

// groups: number + name, and who is in each
async function groupsForm() {
  const people = await q(sb.from("in_people").select("id,name,group_id,role").eq("status", "active").order("name"));
  const m = openModal(`<div class="modal-head"><h2>Groups</h2><button class="btn ghost" data-close>Close</button></div>
    <div id="gr-list">${S.groups.map((g) => `<div class="row" style="gap:8px;margin-bottom:6px"><b style="width:80px">Group ${g.no}</b><input data-gname="${g.id}" value="${esc(g.name)}" placeholder="Name (optional)" style="flex:1"><button class="btn sm ghost" data-gdel="${g.id}">Delete</button></div>`).join("") || `<p class="muted small">No groups yet.</p>`}</div>
    <button class="btn sm" id="gr-add">${ico("plus")} New group</button>
    <h3 style="margin:16px 0 8px">Who is in which group</h3>
    <div class="table-wrap" style="max-height:45vh;overflow:auto"><table style="min-width:0"><tbody>${people.map((p) => `<tr><td>${esc(p.name)}${p.role === "mentor" ? ' <span class="pill info">Mentor</span>' : ""}</td><td><select data-gp="${p.id}"><option value="">No group</option>${S.groups.map((g) => `<option value="${g.id}" ${p.group_id === g.id ? "selected" : ""}>Group ${g.no}${g.name ? " · " + esc(g.name) : ""}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
    <div class="modal-foot"><button class="btn primary" data-close>Done</button></div>`, { wide: true });
  const reload = async () => { S.groups = await q(sb.from("in_groups").select("*").order("no")); closeModal(); groupsForm(); };
  m.querySelector("#gr-add").onclick = async () => { try { await q(sb.from("in_groups").insert({ no: (S.groups.reduce((a, g) => Math.max(a, g.no), 0) || 0) + 1 })); await reload(); } catch (x) { toast(x.message, "error"); } };
  $$("[data-gname]", m).forEach((i) => (i.onchange = async () => { await q(sb.from("in_groups").update({ name: i.value.trim() }).eq("id", i.dataset.gname)); S.groups = await q(sb.from("in_groups").select("*").order("no")); toast("Saved"); }));
  $$("[data-gdel]", m).forEach((b) => (b.onclick = async () => { if (!(await confirmBox("Delete this group?", "People and tasks stay; they just leave the group.", "Delete", { danger: true }))) return; await q(sb.from("in_groups").delete().eq("id", b.dataset.gdel)); await reload(); }));
  $$("[data-gp]", m).forEach((s) => (s.onchange = async () => { await q(sb.from("in_people").update({ group_id: s.value || null }).eq("id", s.dataset.gp)); toast("Saved"); }));
}
document.addEventListener("change", async (e) => {
  const w = e.target.closest("[data-work]"); if (!w) return;
  try { await rpc("in_task_move", { p_task: w.dataset.work, p_status: w.checked ? "doing" : "todo" }); toast(w.checked ? "Marked as working on it" : "Unmarked"); redraw(); } catch (x) { toast(x.message, "error"); w.checked = !w.checked; }
});
document.addEventListener("click", async (e) => {
  const cp = e.target.closest("[data-copy]"); if (cp) return copy(cp.dataset.copy, "Copied");
  const sp = e.target.closest("[data-showpw]"); if (sp) { const s = sp.previousElementSibling; s.textContent = s.textContent.startsWith("•") ? s.dataset.pw : "••••••"; sp.textContent = s.textContent.startsWith("•") ? "Show" : "Hide"; return; }
  const b = e.target.closest("[data-tk]"); if (!b) return; const id = b.dataset.id, a = b.dataset.tk;
  try {
    if (a === "sub") { const [t] = await q(sb.from("in_tasks").select("*").eq("id", id)); return newTask({ parent: t }); }
    if (a === "worth") { const [t] = await q(sb.from("in_tasks").select("*").eq("id", id)); return P.setWorth(t, redraw); }
    if (a === "submit") { const [t] = await q(sb.from("in_tasks").select("id,proof_needed").eq("id", id)); if (t?.proof_needed) return submitProof(t, redraw); }
    if (a === "submit") return formModal({ title: "Submit your work", submitLabel: "Submit", fields: [{ key: "link", label: "Link to your work (Drive, Canva, Figma…)", placeholder: "https://" }, { key: "note", label: "Note", type: "textarea" }],
      onSave: async (v) => { await rpc("in_task_move", { p_task: id, p_status: "review", p_link: v.link || "", p_note: v.note || "" }); toast("Submitted for review"); redraw(); } });
    if (a === "approve") return formModal({ title: "Approve task", submitLabel: "Approve", values: { points: "" }, fields: [...(isMgr() ? [{ key: "points", label: "Points (leave empty for the task's points)", type: "number", min: 0 }] : []), { key: "feedback", label: "Feedback (optional)", type: "textarea" }],
      onSave: async (v) => { await rpc("in_task_review", { p_task: id, p_ok: true, p_feedback: v.feedback || "", p_points: v.points === "" || v.points == null ? null : +v.points }); toast("Approved"); redraw(); } });
    if (a === "redo") return formModal({ title: "Send back", submitLabel: "Send back", fields: [{ key: "feedback", label: "What should change?", type: "textarea", required: true }],
      onSave: async (v) => { await rpc("in_task_review", { p_task: id, p_ok: false, p_feedback: v.feedback }); toast("Sent back with feedback"); redraw(); } });
    if (a === "del") { if (!(await confirmBox("Delete this task?", "It's removed for everyone, with its subtasks.", "Delete", { danger: true }))) return; await q(sb.from("in_tasks").delete().eq("id", id)); toast("Deleted"); }
    redraw();
  } catch (x) { toast(x.message, "error"); }
});
const redraw = () => VIEWS()[S.tab]?.().catch((e) => toast(e.message, "error"));

/* ---------------------------------------------------------------- CRM: every lead and client. Website leads come in by themselves when the admin switches the automation on. */
const SRC = { manual: "Added by hand", website: "Scale website", branditude: "Branditude website", scale_enquiry: "Scale enquiry", scale_signup: "Scale sign-up", whatsapp: "WhatsApp", call: "Phone call", walk_in: "Walk-in", referral: "Referral", instagram: "Instagram", google: "Google", other: "Other" };
const AUTO_SRC = ["website", "branditude", "scale_enquiry", "scale_signup"];
const isOpen = (c) => !["continued", "dropped"].includes(c.status);
// next follow-up: the saved date; clients from before that existed count as due 3 days after their last update
const dueOf = (c) => c.next_follow || (isOpen(c) ? addDays(new Date(c.status_at).toLocaleDateString("en-CA", { timeZone: IST }), 3) : null);
const dueNow = (c) => { const d = dueOf(c); return !!d && d <= todayIST(); };
const again = (c) => !!(c.enquiries > 0 && c.last_enquiry_at && new Date(c.last_enquiry_at) - new Date(c.created_at) > 6e4 && c.last_enquiry_at > c.status_at);
const isNew = (c) => isOpen(c) && !c.followups && ["validated", "free_trial"].includes(c.status);
// demo given: it runs until demo_ends, then the client comes up for a follow-up (the database sets that date). The option stays away until the database part is installed.
const demoOk = () => !S.clients?.length || "demo_ends" in S.clients[0];
const cstFor = (c) => CST.filter(([k]) => k !== "demo_given" || demoOk() || c?.status === k);
const demoOn = (c) => !!c.demo_ends && !c.demo_done && isOpen(c);
const demoOver = (c) => demoOn(c) && c.demo_ends <= todayIST();
const CL_PAGE = 60;
function dueLabel(c) {
  const d = dueOf(c); if (!d) return `<span class="muted">—</span>`;
  const n = Math.round((new Date(d + "T12:00") - new Date(todayIST() + "T12:00")) / 864e5);
  return `<span class="pill ${n < 0 ? "bad" : n === 0 ? "warn" : ""}">${n < 0 ? `${-n} day${n < -1 ? "s" : ""} late` : n === 0 ? "Today" : n === 1 ? "Tomorrow" : fmtShort(d)}</span>`;
}
const clTags = (c) => `${demoOn(c) ? `<span class="pill ${demoOver(c) ? "warn" : "info"}">${demoOver(c) ? "Demo ended" : `Demo ends ${fmtShort(c.demo_ends)}`}</span> ` : ""}${c.source && c.source !== "manual" ? `<span class="tag">${esc(SRC[c.source] || c.source)}</span>` : ""}${c.paid_at && c.status !== "continued" ? ` <span class="pill good">Paid on Scale</span>` : ""}${again(c) ? ` <span class="pill warn">Contacted us again</span>` : ""}`;
const clHello = (c) => waLink(c.phone, `Hi ${c.name}, this is ${S.me.person?.name || "the Branditude team"} from Branditude.`);
const stSelect = (c) => `<select data-cs="${c.id}" class="in-cs st-${c.status}" aria-label="Status of ${esc(c.name)}">${cstFor(c).map(([k, l]) => `<option value="${k}" ${c.status === k ? "selected" : ""}>${l}</option>`).join("")}</select>`;
// Latest leads: when each lead reached us, so new ones are contacted first. A website lead counts from when the form was filled, not from when it was taken;
// a client added by hand counts from when it was added, or from the end of its "arrived on" day if that is earlier.
const LATEST = [["", "All leads"], ["today", "Came today"], ["day", "Last 24 hours"]];
const dayIST = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: IST });
const cameAt = (c) => new Date(c.last_enquiry_at || S.leadAt?.[c.id] || (c.arrive_date && c.arrive_date < dayIST(c.created_at) ? c.arrive_date + "T23:59:59+05:30" : c.created_at));
const isLatest = (c, k) => !k || (k === "today" ? dayIST(cameAt(c)) === todayIST() : Date.now() - cameAt(c) < 864e5);
const latestSeg = (list) => `<div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><b class="small">Latest leads</b><div class="seg" role="group" aria-label="Latest leads">${LATEST.map(([k, l]) => `<button type="button" data-late="${k}" aria-pressed="${(S.clate || "") === k}">${l}${k ? ` ${list.filter((c) => isLatest(c, k)).length}` : ""}</button>`).join("")}</div></div>`;
const noLatest = () => `No leads ${S.clate === "today" ? "came today" : "in the last 24 hours"}${S.cf || S.cq || S.cp || S.cdue || S.csrc ? " with these filters" : ""}.`;
async function loadClients() {
  const [list, web] = await Promise.all([q(sb.from("in_clients").select("*").order("sr", { ascending: false }).limit(2000)), S.leadsOk ? rpc("in_leads").catch(() => null) : null]);
  S.leadAt = Object.fromEntries((web?.leads || []).filter((l) => l.client_id).map((l) => [l.client_id, l.created_at]));
  return (S.clients = list);
}
async function vClients() {
  await loadClients();
  drawClients();
  if (isMgr()) crmAuto().catch(() => {});   // the card stays away until the database part is installed
}
function drawClients() {
  const el = view(), mgr = isMgr(), list = S.clients, f = S.cf, s = (S.cq || "").trim().toLowerCase(), sd = s.replace(/\D/g, ""), pf = S.cp || "", sf = S.csrc || "", df = S.cdue || "", board = S.cview === "board";
  const base = list.filter((c) => (!pf || (pf === "none" ? !c.person_id : c.person_id === pf)) && (!sf || (c.source || "manual") === sf)
    && (!s || `${c.name} ${c.business} ${c.email || ""} ${c.city || ""}`.toLowerCase().includes(s) || (sd.length > 3 && c.phone.replace(/\D/g, "").includes(sd))));
  const DUE = { due: dueNow, new: isNew }, month = todayIST().slice(0, 7);
  const shown = base.filter((c) => (!f || c.status === f) && (!df || DUE[df](c)) && isLatest(c, S.clate));
  if (S.clate) shown.sort((a, b) => cameAt(b) - cameAt(a));
  else if (df === "due") shown.sort((a, b) => (dueOf(a) < dueOf(b) ? -1 : 1));
  const cnt = (k) => base.filter((c) => c.status === k).length, won = base.filter((c) => c.status === "continued"), wonM = won.filter((c) => c.continued_at && new Date(c.continued_at).toLocaleDateString("en-CA", { timeZone: IST }).startsWith(month));
  const page = shown.slice(0, S.cn || CL_PAGE), srcs = Object.keys(SRC).filter((k) => list.some((c) => (c.source || "manual") === k)), sel = (S.csel = S.csel || new Set());
  const kpi = (k, l, n, cls = "") => `<button type="button" class="card in-kpi ${cls}" data-kpi="${k}" aria-pressed="${df === k}"><b>${n}</b><span>${l}</span></button>`;
  el.innerHTML = `<div id="crm-auto"></div>
    <div class="in-kpis crm-kpis">${kpi("due", "To call today", base.filter(dueNow).length, "warn")}${kpi("new", "Not contacted yet", base.filter(isNew).length, "info")}
      <div class="card in-kpi"><b>${base.filter(isOpen).length}</b><span>Open</span></div><div class="card in-kpi good"><b>${wonM.length}</b><span>Continued this month</span></div></div>
    <div class="row crm-bar"><input id="cl-q" type="search" value="${esc(S.cq || "")}" placeholder="Search name, phone, city" aria-label="Search clients">
      ${mgr ? `<select id="cl-p" aria-label="Intern"><option value="">All interns</option><option value="none" ${pf === "none" ? "selected" : ""}>Not assigned (${list.filter((c) => !c.person_id).length})</option>${S.people.map((p) => `<option value="${p.id}" ${pf === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : ""}
      ${srcs.length > 1 ? `<select id="cl-s" aria-label="Came from"><option value="">All sources</option>${srcs.map((k) => `<option value="${k}" ${sf === k ? "selected" : ""}>${SRC[k]}</option>`).join("")}</select>` : ""}
      <div class="seg" role="group" aria-label="Layout">${[["list", "List"], ["board", "Board"]].map(([k, l]) => `<button type="button" data-cv="${k}" aria-pressed="${board === (k === "board")}">${l}</button>`).join("")}</div>
      <span class="grow"></span><button class="btn" id="cl-quote">${ico("receipt")} Quotation</button><button class="btn primary" id="cl-new">${ico("plus")} Add client</button></div>
    ${latestSeg(base)}
    ${board ? "" : `<div class="chips crm-chips"><button type="button" class="chip" data-cf="" aria-pressed="${!f}">All ${base.length}</button>${cstFor().map(([k, l]) => `<button type="button" class="chip" data-cf="${k}" aria-pressed="${f === k}">${l} ${cnt(k)}</button>`).join("")}</div>`}
    ${mgr && !board ? `<div class="row crm-sel" ${sel.size ? "" : "hidden"}><b><span id="cl-n">${sel.size}</span> selected</b><select id="cl-to" aria-label="Give to"><option value="">Share equally in the sales team</option>${S.people.map((p) => `<option value="${p.id}">Give to ${esc(p.name)}</option>`).join("")}</select><button class="btn primary sm" id="cl-give">Assign</button><button class="btn ghost sm" id="cl-clear">Clear</button></div>` : ""}
    ${!shown.length ? empty(list.length && S.clate ? noLatest() : list.length ? "No clients match." : mgr ? "No clients yet. Add them here or let interns add their own." : "No clients yet. Add the clients you are working with.") : board ? clBoard(shown)
      : `<div class="table-wrap crm-wrap"><table class="in-cl"><thead><tr>${mgr ? `<th><input type="checkbox" id="cl-all" aria-label="Select all shown"></th>` : ""}<th>Client</th><th>Status</th><th>Next follow-up</th>${mgr ? "<th>Intern</th>" : ""}<th>Phone</th><th></th></tr></thead><tbody>
      ${page.map((c) => `<tr>${mgr ? `<td class="c-pick"><input type="checkbox" data-sel="${c.id}" ${sel.has(c.id) ? "checked" : ""} aria-label="Select ${esc(c.name)}"></td>` : ""}
        <td class="c-name"><button type="button" class="crm-name" data-cl="open" data-id="${c.id}">${esc(c.name)}</button>${c.business && c.business !== c.name ? `<div class="small muted">${esc(c.business)}</div>` : ""}<div class="crm-tags">${clTags(c)}</div></td>
        <td class="c-st">${stSelect(c)}</td><td class="c-due">${dueLabel(c)}${c.followups ? `<div class="small muted">${c.followups} follow-up${c.followups > 1 ? "s" : ""}</div>` : ""}</td>
        ${mgr ? `<td class="small c-who">${c.person_id ? esc(nameOf(c.person_id)) : `<span class="pill bad">Not assigned</span>`}</td>` : ""}
        <td class="small c-ph">${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : "—"}</td>
        <td class="c-act">${c.phone ? `<a class="btn sm" href="${esc(clHello(c))}" target="_blank" rel="noopener">WhatsApp</a> ` : ""}<button class="btn sm" data-cl="fu" data-id="${c.id}">Follow-up</button> <button class="btn sm ghost" data-cl="quote" data-id="${c.id}">Quote</button></td></tr>`).join("")}</tbody></table></div>
      ${shown.length > page.length ? `<p style="text-align:center;margin:12px 0"><button class="btn" id="cl-more">Show more (${shown.length - page.length} left)</button></p>` : ""}`}`;
  const set = (o) => { Object.assign(S, { cn: CL_PAGE }, o); drawClients(); if (mgr && S.crm) drawAuto(); };
  $$("[data-cf]", el).forEach((b) => (b.onclick = () => set({ cf: b.dataset.cf })));
  $$("[data-late]", el).forEach((b) => (b.onclick = () => set({ clate: b.dataset.late })));
  $$("[data-kpi]", el).forEach((b) => (b.onclick = () => set({ cdue: df === b.dataset.kpi ? "" : b.dataset.kpi })));
  $$("[data-cv]", el).forEach((b) => (b.onclick = () => set({ cview: b.dataset.cv, cf: "" })));
  $("#cl-q").oninput = (e) => { S.cq = e.target.value; clearTimeout(S.cqT); S.cqT = setTimeout(() => { if (S.tab !== "clients") return; set({}); const i = $("#cl-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
  $("#cl-p") && ($("#cl-p").onchange = (e) => set({ cp: e.target.value }));
  $("#cl-s") && ($("#cl-s").onchange = (e) => set({ csrc: e.target.value }));
  $("#cl-more") && ($("#cl-more").onclick = () => set({ cn: (S.cn || CL_PAGE) + CL_PAGE }));
  $("#cl-new").onclick = () => clientForm();
  $("#cl-quote").onclick = () => quoteForm();
  const selN = () => { $("#cl-n").textContent = sel.size; $(".crm-sel", el).hidden = !sel.size; };
  $$("[data-sel]", el).forEach((b) => (b.onchange = () => { b.checked ? sel.add(b.dataset.sel) : sel.delete(b.dataset.sel); selN(); }));
  $("#cl-all") && ($("#cl-all").onchange = (e) => { shown.forEach((c) => (e.target.checked ? sel.add(c.id) : sel.delete(c.id))); $$("[data-sel]", el).forEach((b) => (b.checked = sel.has(b.dataset.sel))); selN(); });
  $("#cl-clear") && ($("#cl-clear").onclick = () => { sel.clear(); set({}); });
  $("#cl-give") && ($("#cl-give").onclick = async (e) => { const to = $("#cl-to").value, ids = [...sel], had = list.filter((c) => sel.has(c.id) && c.person_id && c.person_id !== to).length;
    if (had && !(await confirmBox(`Assign ${ids.length} clients?`, `${had} of them already belong to an intern and will move.`, "Assign"))) return;
    e.target.disabled = true; try { const n = await rpc("in_clients_assign", { p_ids: ids, p_person: to || null }); toast(`${n} client${n === 1 ? "" : "s"} assigned`); sel.clear(); vClients(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  wireClients(el);
}
function clBoard(rows) {
  return `<div class="crm-board">${cstFor().map(([k, l]) => { const cs = rows.filter((c) => c.status === k);
    return `<section aria-label="${esc(l)}"><h3>${l} <span class="muted">${cs.length}</span></h3>${cs.slice(0, 40).map((c) => `<article class="card"><button type="button" class="crm-name" data-cl="open" data-id="${c.id}">${esc(c.name)}</button>
      ${c.business && c.business !== c.name ? `<div class="small muted">${esc(c.business)}</div>` : ""}<div class="crm-tags">${isOpen(c) || c.next_follow ? dueLabel(c) : ""} ${clTags(c)}</div>${isMgr() ? `<div class="small muted">${c.person_id ? esc(nameOf(c.person_id)) : "Not assigned"}</div>` : ""}${stSelect(c)}</article>`).join("")}
      ${cs.length > 40 ? `<p class="small muted">${cs.length - 40} more in the list view</p>` : ""}</section>`; }).join("")}</div>`;
}
function wireClients(el) {
  $$("[data-cs]", el).forEach((s) => (s.onchange = async () => { const c0 = S.clients.find((c) => c.id === s.dataset.cs), was = c0.status;
    if (s.value === "demo_given") { s.value = was; return demoForm(c0); }   // asks how long first
    try { await rpc("in_client_save", { p: { id: s.dataset.cs, status: s.value } }); toast(s.value === "continued" ? "🎉 Continued! Kunal gets a WhatsApp." : "Status updated"); vClients(); if (!isMgr()) chBanner().catch(() => {}); } catch (x) { s.value = was; toast(x.message, "error"); } }));
  $$("[data-cl]", el).forEach((b) => (b.onclick = () => { const c = S.clients.find((x) => x.id === b.dataset.id), a = b.dataset.cl;
    if (a === "open") return clientOpen(c);
    if (a === "quote") return quoteForm(c);
    if (a === "fu") followForm(c); }));
}
function followForm(c) {
  formModal({ title: `Follow-up with ${c.name}`, submitLabel: "Save follow-up", fields: [{ key: "note", label: "What did you send or discuss? (optional)", type: "textarea", full: true },
    ...("next_follow" in c ? [{ key: "next", label: "Call again on", type: "date", help: demoOn(c) && !demoOver(c) ? `Leave empty and it comes back when the demo ends (${fmtShort(c.demo_ends)}) or earlier.` : "Leave empty and it comes back in 2 days." }] : [])],
    onSave: async (v) => { await rpc("in_client_followup", { p_client: c.id, p_note: v.note || "", ...(v.next ? { p_next: v.next } : {}) }); toast("Follow-up saved"); vClients(); } });
}
// demo given: how long it runs. On the day it ends the client is in "To call today" and in the intern's alerts.
const DEMO_DAYS = [1, 2, 3, 5, 7, 10, 14, 21, 30];
function demoForm(c) {
  const gap = (a, b) => Math.round((new Date(b + "T12:00") - new Date(a + "T12:00")) / 864e5), had = demoOn(c) ? gap(c.demo_from, c.demo_ends) : 7, listed = DEMO_DAYS.includes(had);
  formModal({ title: `Demo given to ${c.name}`, submitLabel: "Save demo", values: { days: listed ? had : 7, from: demoOn(c) ? c.demo_from : todayIST(), end: listed ? "" : c.demo_ends },
    fields: [{ key: "days", label: "How long is the demo?", type: "select", options: DEMO_DAYS.map((n) => [n, `${n} day${n > 1 ? "s" : ""}`]) }, { key: "from", label: "Demo given on", type: "date", required: true },
      { key: "end", label: "Or choose the day it ends", type: "date", full: true, help: "Only if the length isn't in the list. The follow-up comes up by itself on the day the demo ends (on Monday if that is a Sunday)." }],
    onSave: async (v) => { const r = await rpc("in_client_demo", { p_client: c.id, p_days: v.end ? gap(v.from, v.end) : +v.days, p_from: v.from }); toast(`Demo saved. Follow-up on ${fmtShort(r.next_follow)}`); if (S.tab === "clients") vClients(); else redraw(); } });
}
// one client: details, quick actions and everything that happened so far
async function clientOpen(c) {
  const row = (l, v) => (v ? `<div><span class="small muted">${l}</span><div>${v}</div></div>` : "");
  const m = openModal(`<div class="modal-head"><h2>${esc(c.name)}</h2><button class="btn ghost" data-close>Close</button></div><div class="crm-tags">${clTags(c)}</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin:10px 0 14px">${c.phone ? `<a class="btn primary" href="tel:${esc(c.phone)}">Call</a><a class="btn" href="${esc(clHello(c))}" target="_blank" rel="noopener">WhatsApp</a>` : ""}${c.email ? `<a class="btn" href="mailto:${esc(c.email)}">Email</a>` : ""}<button class="btn" data-o="fu">Follow-up</button>${demoOk() && c.status !== "continued" ? `<button class="btn" data-o="demo">${demoOn(c) ? "Change demo" : "Demo given"}</button>` : ""}<button class="btn" data-o="quote">Quote</button><button class="btn ghost" data-o="edit">Edit</button></div>
    <div class="crm-facts">${row("Status", esc(cst(c.status)[1]))}${row("Next follow-up", dueOf(c) ? dueLabel(c) : "")}${row("Demo", c.demo_ends ? `${fmtShort(c.demo_from)} to ${fmtShort(c.demo_ends)}` : "")}${row("Phone", esc(c.phone))}${row("Email", esc(c.email))}${row("Business", esc(c.business))}${row("City", esc(c.city))}${row("Intern", c.person_id ? esc(nameOf(c.person_id)) : "Not assigned")}${row("Arrived on", fmtDate(c.arrive_date))}</div>
    ${c.notes ? `<h3 style="margin:16px 0 0">Notes</h3><p style="white-space:pre-wrap;margin:4px 0 0">${esc(c.notes)}</p>` : ""}<h3 style="margin:16px 0 0">History</h3><div id="cl-log"><span class="spinner"></span></div>`, { wide: true });
  $$("[data-o]", m).forEach((b) => (b.onclick = () => ({ fu: followForm, demo: demoForm, quote: quoteForm, edit: clientForm })[b.dataset.o](c)));
  const box = $("#cl-log", m);
  try { const log = await q(sb.from("in_client_log").select("*").eq("client_id", c.id).order("at", { ascending: false }).limit(100));
    box.innerHTML = log.length ? `<ol class="crm-log">${log.map((l) => `<li><span class="small muted">${new Date(l.at).toLocaleString("en-IN", { timeZone: IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}${l.by_person ? " · " + esc(nameOf(l.by_person)) : ""}</span><div>${/^(note|followed_up)$/.test(l.status) && l.note ? "" : `<b>${esc(cst(l.status)[1])}</b>${l.note ? " · " : ""}`}${esc(l.note)}</div></li>`).join("")}</ol>` : `<p class="muted small">Nothing recorded yet.</p>`;
  } catch (x) { box.textContent = x.message; }
}
// automation (admin): one switch, how leads are shared, which websites, and leads from before
async function crmAuto() { S.crm = await rpc("in_crm_state"); if (S.tab === "clients") drawAuto(); }
function drawAuto() {
  const box = $("#crm-auto"), a = S.crm; if (!box) return;
  const wait = AUTO_SRC.filter((k) => a.sources.includes(k)).reduce((n, k) => n + (a.waiting[k] || 0), 0);
  box.innerHTML = `<details class="card crm-auto" ${S.crmOpen ?? !a.on ? "open" : ""}><summary><span class="pill ${a.on ? "good" : ""}">${a.on ? "On" : "Off"}</span> <b>Automatic leads</b> <span class="small muted">${a.on ? `${a.came_in} came in by themselves in the last 30 days` : "Website leads don't come into the CRM by themselves yet"}</span></summary>
    <div class="row" style="gap:10px;flex-wrap:wrap;margin:12px 0"><button class="btn ${a.on ? "" : "primary"}" id="au-on">${a.on ? "Switch off" : "Switch on"}</button>
      <label class="row" style="gap:6px"><span class="small">New leads go to</span><select id="au-share" style="width:auto"><option value="turns" ${a.share === "turns" ? "selected" : ""}>The sales team, in equal turns</option><option value="pick" ${a.share === "pick" ? "selected" : ""}>Whoever takes them first</option></select></label></div>
    <div class="crm-src">${AUTO_SRC.map((k) => `<label class="check"><input type="checkbox" data-src="${k}" ${a.sources.includes(k) ? "checked" : ""}> ${{ website: "Contact form on scale.branditudeglobal.com", branditude: "Contact form on branditudeglobal.com", scale_enquiry: "Plan enquiries and call-back requests on Scale", scale_signup: "New sign-ups on Scale" }[k]}</label>`).join("")}</div>
    <p class="small" style="margin:12px 0 0"><b>Sales team:</b> ${a.team.length ? a.team.map((t) => `${esc(t.name)} (${t.n}, until ${fmtShort(t.until)})`).join(", ") : "nobody. New leads will wait without an owner."} <button class="btn ghost sm" id="au-team">Change</button></p>
    ${wait ? `<div class="row crm-wait"><span class="grow"><b>${wait} earlier lead${wait > 1 ? "s are" : " is"} not in the CRM.</b> ${AUTO_SRC.filter((k) => a.waiting[k] && a.sources.includes(k)).map((k) => `${SRC[k]} ${a.waiting[k]}`).join(", ")}</span><button class="btn sm" id="au-in">Bring ${wait > 1 ? "them" : "it"} in</button></div>` : ""}
    <p class="small muted" style="margin:10px 0 0">Someone already in the CRM isn't added twice: their client gets a note and comes up for a call. No message is sent to the lead.</p></details>`;
  $("details", box).ontoggle = (e) => (S.crmOpen = e.target.open);
  const save = async (p, msg) => { try { S.crm = await rpc("in_crm_set", { p }); S.crmOpen = true; toast(msg); } catch (x) { toast(x.message, "error"); } drawAuto(); };
  $("#au-on").onclick = () => save({ on: !a.on }, a.on ? "Automatic leads are off" : "On. New website leads now come in by themselves.");
  $("#au-share").onchange = (e) => save({ share: e.target.value }, "Saved");
  $$("[data-src]", box).forEach((i) => (i.onchange = () => save({ sources: $$("[data-src]", box).filter((x) => x.checked).map((x) => x.dataset.src) }, "Saved")));
  $("#au-in") && ($("#au-in").onclick = async (e) => { if (!(await confirmBox(`Bring in ${wait} earlier lead${wait > 1 ? "s" : ""}?`, a.share === "turns" ? "They are shared in the sales team and come up for a call today." : "They go to New leads, where the sales team can take them.", "Bring in"))) return;
    try { const n = await rpc("in_crm_bring_in"); toast(`${n} lead${n === 1 ? "" : "s"} brought in`); vClients(); } catch (x) { toast(x.message, "error"); } });
  $("#au-team").onclick = () => { const on = a.team.map((t) => t.id);
    formModal({ title: "Sales team", submitLabel: "Save", values: { ids: on, until: a.team.map((t) => t.until).sort().pop() || addDays(todayIST(), 21) },
      fields: [{ key: "ids", label: "These interns get new leads", type: "multiselect", options: S.people.map((p) => [p.id, p.name]), full: true }, { key: "until", label: "Until", type: "date", required: true }],
      onSave: async (v) => { for (const p of S.people) { if (v.ids.includes(p.id)) await rpc("in_sales_team_set", { p_person: p.id, p_on: true, p_until: v.until }); else if (on.includes(p.id)) await rpc("in_sales_team_set", { p_person: p.id, p_on: false }); }
        toast("Sales team saved"); await crmAuto(); } }); };
}
function clientForm(c) {
  const mgr = isMgr(), full = !S.clients?.length || "source" in S.clients[0];
  formModal({ title: c ? c.name : "Add client", submitLabel: "Save", values: c || { arrive_date: todayIST(), status: "validated", person_id: myId() || "", source: "" },
    fields: [{ key: "name", label: "Client name", required: true }, { key: "business", label: "Business / company" }, { key: "phone", label: "Phone number", type: "tel" },
      ...(full ? [{ key: "email", label: "Email", type: "email" }, { key: "city", label: "City" }, { key: "source", label: "Came from", type: "select", options: [...(c ? [] : [["", "Choose"]]), ...Object.entries(SRC).filter(([k]) => !AUTO_SRC.includes(k) || c?.source === k)] }] : []),
      { key: "status", label: "Current status", type: "select", options: cstFor(c).map(([k, l]) => [k, l]), help: demoOk() ? "Demo given: you choose how long it runs in the next step." : "" }, ...(full ? [{ key: "next_follow", label: "Next follow-up", type: "date", help: "Empty: set by itself from the status." }] : []), { key: "arrive_date", label: "Client arrived on", type: "date" },
      ...(mgr ? [{ key: "person_id", label: "Assigned to intern", type: "select", options: [["", "Not assigned"], ...S.people.map((p) => [p.id, p.name])] },
        { key: "group_id", label: "Group", type: "select", options: [["", "No group"], ...S.groups.map((g) => [g.id, grpLabel(g.id)])] }] : []),
      { key: "notes", label: "Notes", type: "textarea", full: true }],
    onSave: async (v) => {
      const k = String(v.phone || "").replace(/\D/g, "").slice(-10), dup = !c && k.length === 10 && (S.clients || []).find((x) => x.phone.replace(/\D/g, "").slice(-10) === k);
      if (dup) throw new Error(`This number is already in the CRM: ${dup.name}`);
      if (c && v.next_follow === c.next_follow) delete v.next_follow;   // unchanged: let a new status move the date
      const demo = v.status === "demo_given" && c?.status !== "demo_given"; if (demo) delete v.status;
      const r = await rpc("in_client_save", { p: { ...(c ? { id: c.id } : {}), ...v } }); if (demo) setTimeout(() => demoForm(r));   // after this form has closed
      toast(c ? "Saved" : "Client added"); if (S.tab === "clients") vClients(); else redraw(); } });
}

/* ---------------------------------------------------------------- Quotation (live prices from scale.branditudeglobal.com) on the Branditude letterhead */
async function quoteForm(client) {
  const pl = await rpc("in_price_list"), sel = new Map(); let bill = "monthly", cp = null;
  // Only what we sell from 21 Dec: plan families as on the website, then add-ons & one-time items. One-time setup fees are added to the total.
  const famOf = (n) => /^FoodieWoodie/.test(n) ? "FoodieWoodie · restaurants & cafés" : /^School/.test(n) ? "Schools & colleges" : /^Coaching/.test(n) ? "Coaching classes" : /^Game Club/.test(n) ? "Gaming zones" : "₹199 products · any business";
  const items = [...pl.packages.map((p) => ({ kind: "package", id: p.id, name: p.name, blurb: (+p.setup ? `+ ${inr(p.setup)} one-time setup · ` : "") + (p.tagline || ""), feats: p.features || [], setup: +p.setup || 0, price: () => (bill === "yearly" ? +p.yearly : +p.monthly), per: () => (bill === "yearly" ? "/year" : "/month"), grp: famOf(p.name) })),
    ...pl.modules.map((p) => ({ kind: "module", id: p.id, name: p.name + " (add-on)", blurb: p.blurb, feats: [], price: () => +p.monthly * (bill === "yearly" ? 10 : 1), per: () => (bill === "yearly" ? "/year" : "/month"), grp: "Add-ons & one-time" })),
    ...pl.products.map((p) => ({ kind: "product", id: p.id, name: p.name, blurb: p.blurb, feats: [], price: () => +p.price, per: () => (p.billing === "monthly" ? "/month" : " one-time"), grp: "Add-ons & one-time" }))];
  const groups = [...new Set(items.map((i) => i.grp))];
  const ph0 = String(client?.phone || "").replace(/^\+91/, "");
  const m = openModal(`<div class="modal-head"><h2>New quotation</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:-6px">Prices are live from the website. Only the plans and add-ons we sell from 21 Dec are listed.</p>
    <div class="qv-cust"><div class="field"><label for="qt-to">Customer name *</label><input id="qt-to" required maxlength="120" value="${esc(client?.name || "")}" placeholder="e.g. Rohan Sharma"></div>
      <div class="field"><label for="qt-biz">Business name</label><input id="qt-biz" maxlength="160" value="${esc(client?.business || "")}" placeholder="e.g. Shree Style Café"></div>
      <div class="field"><label for="qt-ph">Mobile number *</label><input id="qt-ph" type="tel" inputmode="tel" maxlength="16" value="${esc(ph0)}" placeholder="98765 43210"></div>
      <div class="field"><label>Billing</label><div class="seg" role="group"><button type="button" data-bill="monthly" aria-pressed="true">Monthly</button><button type="button" data-bill="yearly" aria-pressed="false">Yearly · 2 months free</button></div></div></div>
    <div id="qt-items" class="qv-items"></div>
    <div class="fields"><div class="field"><label for="qt-cp">Discount coupon</label><div class="row" style="gap:6px"><input id="qt-cp" placeholder="Coupon code" style="flex:1"><button type="button" class="btn" id="qt-apply">Apply</button></div><span class="small" id="qt-cpm"></span></div>
      <div class="field"><label for="qt-valid">Valid till</label><input id="qt-valid" type="date" value="${addDays(todayIST(), 15)}"></div>
      <div class="field" style="grid-column:1/-1"><label for="qt-note">Note for the customer (optional)</label><textarea id="qt-note" rows="2" placeholder="e.g. Setup this Saturday, includes training for 2 staff"></textarea></div></div>
    <div class="qv-sum" id="qt-tot"></div><p class="err" id="qt-err"></p>
    <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="qt-go">${ico("receipt")} Save & download PDF</button></div>`, { wide: true });
  const g = (s) => m.querySelector(s);
  const calc = () => { const lines = [...sel.entries()].map(([k, qty]) => { const it = items.find((i) => i.kind + i.id === k); return { it, qty, amt: (it.price() + (it.setup || 0)) * qty }; });
    const sub = lines.reduce((t, l) => t + l.amt, 0);
    const base = cp ? lines.filter((l) => l.it.kind !== "package" || !cp.package_ids || cp.package_ids.includes(l.it.id)).reduce((t, l) => t + l.it.price() * l.qty, 0) : 0;
    const disc = cp ? Math.min(base, cp.type === "percent" ? Math.round(base * cp.value) / 100 : +cp.value) : 0, gst = Math.round((sub - disc) * (+pl.gst || 0) * 100) / 100;
    return { lines, sub, disc, gst, total: Math.round(sub - disc + gst) }; };
  const paint = () => { g("#qt-items").innerHTML = groups.map((gr) => `<div class="qv-grp"><h4>${esc(gr)}</h4><div class="qv-grid">${items.filter((i) => i.grp === gr).map((i) => { const k = i.kind + i.id, on = sel.has(k);
      return `<label class="qv-it ${on ? "on" : ""}"><input type="checkbox" data-qi="${k}" ${on ? "checked" : ""}><span class="qv-box" aria-hidden="true"></span><span class="qv-tx"><b>${esc(i.name)}</b><span>${esc(String(i.blurb || "").slice(0, 120))}</span></span><span class="qv-pr"><b>${inr(i.price())}</b><small>${i.per()}</small></span>${on && i.kind === "product" ? `<input class="qv-qty" type="number" min="1" max="100" value="${sel.get(k)}" data-qq="${k}" aria-label="Quantity">` : ""}</label>`; }).join("")}</div></div>`).join("");
    const c = calc(); g("#qt-tot").innerHTML = c.lines.length ? `<div><span>${c.lines.length} item${c.lines.length > 1 ? "s" : ""} selected</span><b class="num">${inr(c.sub)}</b></div>${c.disc ? `<div><span>Coupon ${esc(cp.code)}</span><b class="num">−${inr(c.disc)}</b></div>` : ""}${c.gst ? `<div><span>GST</span><b class="num">${inr(c.gst)}</b></div>` : ""}<div class="g"><span>First payment</span><b class="num">${inr(c.total)}</b></div>` : `<p class="muted small" style="margin:0">Tick the plans and add-ons the customer wants.</p>`;
    $$("[data-qi]", m).forEach((x) => (x.onchange = () => { x.checked ? sel.set(x.dataset.qi, 1) : sel.delete(x.dataset.qi); paint(); }));
    $$("[data-qq]", m).forEach((x) => { x.onclick = (e) => e.stopPropagation(); x.onchange = () => { sel.set(x.dataset.qq, Math.max(1, Math.min(100, +x.value || 1))); paint(); }; }); };
  $$("[data-bill]", m).forEach((b) => (b.onclick = () => { bill = b.dataset.bill; $$("[data-bill]", m).forEach((x) => x.setAttribute("aria-pressed", x === b)); paint(); }));
  g("#qt-apply").onclick = async () => { const code = g("#qt-cp").value.trim(); if (!code) { cp = null; g("#qt-cpm").textContent = ""; return paint(); }
    const r = await rpc("in_coupon", { p_code: code }); cp = r.ok ? r : null; g("#qt-cpm").textContent = r.ok ? `✓ ${r.type === "percent" ? +r.value + "% off" : "₹" + +r.value + " off"}` : "This coupon is not valid"; g("#qt-cpm").style.color = r.ok ? "var(--good)" : "var(--bad)"; paint(); };
  g("#qt-go").onclick = async (e) => { const b = e.currentTarget; g("#qt-err").textContent = "";
    const name = g("#qt-to").value.trim(), phone = g("#qt-ph").value.trim(), digits = phone.replace(/\D/g, "");
    if (!name) { g("#qt-err").textContent = "Enter the customer's name."; return g("#qt-to").focus(); }
    if (digits.length < 10) { g("#qt-err").textContent = "Enter the customer's 10-digit mobile number."; return g("#qt-ph").focus(); }
    if (!sel.size) { g("#qt-err").textContent = "Tick at least one plan or add-on."; return; }
    b.disabled = true;
    try { const qt = await rpc("in_quote_save", { p: { client_id: client?.id || "", to_name: name, to_business: g("#qt-biz").value.trim(), to_phone: phone, coupon: cp?.code || "", valid_till: g("#qt-valid").value, note: g("#qt-note").value,
        lines: [...sel.entries()].map(([k, qty]) => { const it = items.find((i) => i.kind + i.id === k); return { kind: it.kind, id: it.id, billing: bill, qty }; }) } });
      const feats = { byId: Object.fromEntries(items.map((i) => [i.id, i.kind === "package" ? i.feats : (i.blurb ? [i.blurb] : [])])), byName: Object.fromEntries(items.filter((i) => i.kind === "package").map((i) => [i.name, i.feats])) };
      closeModal(); printQuote(qt, pl.agency || {}, feats); toast(`Quotation #${qt.no} saved`); if (S.tab === "clients") vClients();
    } catch (x) { g("#qt-err").textContent = x.message; b.disabled = false; } };
  paint();
}
// Rupees in words, Indian numbering (e.g. 15990 → "Fifteen thousand nine hundred ninety")
function inWords(n) {
  n = Math.round(+n || 0); if (!n) return "Zero";
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"],
    t = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x) => (x < 20 ? a[x] : t[Math.floor(x / 10)] + (x % 10 ? " " + a[x % 10] : "")), three = (x) => (x >= 100 ? a[Math.floor(x / 100)] + " Hundred" + (x % 100 ? " " + two(x % 100) : "") : two(x));
  const parts = [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]], out = [];
  for (const [v, w] of parts) if (n >= v) { out.push(two(Math.floor(n / v)) + " " + w); n %= v; }
  if (n) out.push(three(n));
  return out.join(" ");
}
// The printed quotation: a professional A4 document (print dialog → Save as PDF). Lists every feature of each selected plan.
// Restaurant / POS quotes are branded FoodieWoodie only; everything else is Branditude. Colours follow the product.
function printQuote(qt, ag, feats = {}) {
  const me = S.me.person || {}, by = me.name || "Branditude team", w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups to download the quotation", "error");
  const phone = ag.phone || ag.whatsapp || "+91 88558 37148", email = ag.email || "kunal@branditudeglobal.com", addr = ag.address || "Khamla Road, New Sneh Nagar, Nagpur, Maharashtra 440015";
  const O = "https://scale.branditudeglobal.com", names = qt.lines.map((l) => l.name).join(" ");
  const fw = qt.lines.every((l) => /FoodieWoodie|Zomato|Swiggy|QR Menu|Online Ordering|Accounts|Loyalty|Review|Staff/.test(l.name)) && /FoodieWoodie|Online Ordering/.test(names);
  const edu = /School|Coaching/.test(names), yearly = qt.lines.some((l) => l.per === "per year");
  const printer = /FoodieWoodie (Complete|Full App)/.test(names) && yearly;
  // [ink, accent 1, accent 2, tint, soft line]
  const P = fw ? ["#2a1720", "#ff6a1a", "#b0124a", "#fff5ee", "#f3e4dc"] : /School/.test(names) ? ["#0f2a1f", "#2bb673", "#0e4d34", "#eef8f2", "#d9eee2"]
    : /Coaching/.test(names) ? ["#141b3d", "#ff8a1f", "#1b2b63", "#eef1fb", "#dde3f5"] : /Game/.test(names) ? ["#1a1033", "#22d3ee", "#5b21b6", "#f3efff", "#e2dbf7"] : ["#121a33", "#2f80ed", "#1f3a8a", "#eef3ff", "#dbe4f7"];
  const [INK, A1, A2, TINT, LINE] = P, brand = fw ? "FoodieWoodie" : "Branditude Global";
  const recur = qt.lines.filter((l) => /per (month|year)/.test(l.per)), once = qt.lines.filter((l) => !/per (month|year)/.test(l.per)), sumOf = (x) => x.reduce((t, l) => t + +l.amount, 0);
  // full feature list: "Everything in <plan>" is replaced by that plan's own features (recursively); offer lines are covered in "Included"
  const byId = feats.byId || feats, byName = feats.byName || {};
  const expand = (list, seen = new Set()) => list.flatMap((x) => { const m = /^Everything in (.+?)(?: \(.*\))?$/.exec(x); const nm = m && Object.keys(byName).find((k) => k === m[1] || k === "FoodieWoodie " + m[1] || k.endsWith(m[1]));
      if (nm && !seen.has(nm)) { seen.add(nm); return expand(byName[nm], seen); } return [x]; })
    .filter((x) => !/^🎁|^Optional/.test(x));
  const scope = qt.lines.filter((l) => l.kind !== "setup").map((l) => ({ name: l.name, per: l.per, f: [...new Set(expand(byId[l.id] || []))] }));
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1), qno = "QTN-" + String(qt.no).padStart(4, "0");
  const incl = ["3-day free trial before the first payment", `Complete setup by our team (${fw ? "menu, tables, printer, staff" : "data, staff, Google profile"})`, "Training for the owner and staff", "Support on WhatsApp and phone", "Free updates to every feature in the plan", ...(printer ? ["Thermal bill printer, free with yearly Complete / Full App"] : []), ...(yearly ? ["Yearly billing: 12 months for the price of 10"] : [])];
  const extras = ["WhatsApp messages: prepaid credits, about ₹1.20–1.45 per promotional message and ₹0.16–0.19 per bill, reminder or alert",
    ...(fw ? ["Porter / partner delivery fares, at actual rates per trip", "Online payments: 4% on our gateway, or your own Razorpay / Cashfree at their rates", "Own Android & iPhone app on Play Store / App Store, only if required (one-time); Google and Apple developer fees are paid to them", ...(printer ? [] : ["Thermal bill printer (free with Complete or Full App on yearly billing)"])] : []),
    ...(edu ? ["SMS credits for parents not on WhatsApp", "Online fee payment gateway charges", "Android & iPhone app on Play Store / App Store, only if required (one-time)", "Biometric / RFID hardware, if required"] : [])];
  const terms = [`Prices are in Indian Rupees${+qt.gst ? " and include GST as shown" : "; GST will be added if applicable"}.`,
    `Plans are billed ${yearly ? "yearly" : "monthly"} in advance and renew automatically; they can be stopped any time before the next renewal. No long-term contract.`,
    "One-time items are payable once, along with the first payment.", "Setup starts after confirmation; most businesses are live the same day.",
    "Usage-based charges are billed only if those services are used.", `This quotation is valid till ${fmtDate(qt.valid_till)}.`];
  const row = (l, i) => `<tr><td class="c n">${String(i + 1).padStart(2, "0")}</td><td><b>${esc(l.name)}</b></td><td class="c"><span class="tag">${esc(cap(l.per))}</span></td><td class="c">${l.qty}</td><td class="r">${inr(l.price)}</td><td class="r"><b>${inr(l.amount)}</b></td></tr>`;
  const logo = fw ? `<img class="lgfw" src="${O}/assets/img/promo/foodiewoodie-logo-t.png" alt="FoodieWoodie">` : `<img class="lgb" src="${O}/assets/img/branditude-logo.png" alt="Branditude">`;
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Quotation ${qno} - ${esc(qt.to_business || qt.to_name || "")} - ${brand}</title>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Fraunces:opsz,wght@9..144,500;9..144,700&display=swap" rel="stylesheet"><style>
  @page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0}body{font:9.8pt/1.55 "Plus Jakarta Sans","Segoe UI",Arial,sans-serif;color:${INK};-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .pg{padding:0 0 12mm}.wrap{padding:0 15mm}.serif{font-family:Fraunces,Georgia,serif}
  .lh{background:${TINT};padding:10mm 15mm 8mm;display:flex;justify-content:space-between;align-items:center;position:relative}.lh:after{content:"";position:absolute;left:0;right:0;bottom:0;height:1.6mm;background:linear-gradient(90deg,${A1},${A2})}
  .lgfw{height:30mm}.lgb{height:21mm}.lh .co{text-align:right;font-size:8.6pt;color:${INK}cc;line-height:1.6}.lh .co b{font:700 12pt "Plus Jakarta Sans";color:${INK};display:block}.lh .co .by{font-size:8pt;color:${A2};font-weight:700;letter-spacing:.06em}
  .ttl{display:flex;justify-content:space-between;align-items:flex-end;margin:9mm 0 6mm}.ttl h1{margin:0;font:700 34pt/1 Fraunces,Georgia,serif;letter-spacing:-.01em}.ttl h1 span{color:${A2}}
  .meta{display:flex;gap:2.5mm}.meta div{border:1px solid ${LINE};border-radius:3mm;padding:2mm 3.5mm;text-align:left;min-width:28mm}.meta small{display:block;font-size:7.4pt;font-weight:700;letter-spacing:.08em;color:${INK}88}.meta b{font-size:10pt}
  .parties{display:grid;grid-template-columns:1.15fr 1fr;gap:5mm;margin-bottom:7mm}.box{border-radius:4mm;padding:4.5mm 5mm;border:1px solid ${LINE}}.box.to{background:${TINT};border-color:transparent}
  .box small{display:block;font-size:7.4pt;font-weight:800;letter-spacing:.1em;color:${A2};margin-bottom:1.5mm}.box b{font-size:12.5pt;display:block}.box div{color:${INK}bb;font-size:9.2pt}
  table.it{width:100%;border-collapse:separate;border-spacing:0;font-size:9.4pt}table.it th{background:${INK};color:#fff;font-weight:600;font-size:8.4pt;letter-spacing:.04em;padding:3mm;text-align:left}table.it th:first-child{border-radius:3mm 0 0 3mm}table.it th:last-child{border-radius:0 3mm 3mm 0}
  table.it th.c,table.it td.c{text-align:center}table.it th.r,table.it td.r{text-align:right}table.it td{padding:3.2mm 3mm;border-bottom:1px solid ${LINE};font-variant-numeric:tabular-nums}td.n{color:${INK}77;font-weight:700}
  .tag{display:inline-block;background:${TINT};color:${A2};border-radius:20mm;padding:.5mm 2.6mm;font-size:8pt;font-weight:700}
  .sum{display:grid;grid-template-columns:1fr 74mm;gap:7mm;margin-top:5mm;align-items:stretch}.words{border:1px dashed ${LINE};border-radius:4mm;padding:4mm 5mm;font-size:8.8pt;color:${INK}aa}.words b{display:block;color:${INK};font-size:10pt;margin-top:1mm}
  .tot{border-radius:4mm;background:linear-gradient(135deg,${A1},${A2});color:#fff;padding:4.5mm 5mm}.tot div{display:flex;justify-content:space-between;font-size:9pt;opacity:.92;padding:.6mm 0}.tot .g{opacity:1;border-top:1px solid #ffffff55;margin-top:2mm;padding-top:2.5mm;align-items:baseline}.tot .g span{font-weight:700}.tot .g b{font:700 21pt Fraunces,Georgia,serif}
  h2{font:700 13pt Fraunces,Georgia,serif;margin:9mm 0 3.5mm;display:flex;align-items:center;gap:3mm}h2:after{content:"";flex:1;height:1px;background:${LINE}}
  .sc{break-inside:avoid;margin-bottom:4mm;border:1px solid ${LINE};border-radius:4mm;overflow:hidden}.sc .hd{padding:2.8mm 4.5mm;display:flex;justify-content:space-between;align-items:center;background:${TINT};font-weight:800;font-size:10.2pt}.sc .hd span{font-weight:600;color:${A2};font-size:8.4pt}
  .sc ul{margin:0;padding:3.5mm 4.5mm 2.5mm;list-style:none;columns:2;column-gap:9mm}.sc li{position:relative;padding:0 0 1.6mm 5.5mm;font-size:9pt;break-inside:avoid}
  .sc li:before{content:"";position:absolute;left:0;top:1.2mm;width:3.2mm;height:3.2mm;border-radius:50%;background:linear-gradient(135deg,${A1},${A2})}.sc li:after{content:"";position:absolute;left:1mm;top:2mm;width:1.3mm;height:.7mm;border-left:1.2px solid #fff;border-bottom:1.2px solid #fff;transform:rotate(-45deg)}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:5mm;break-inside:avoid}.card{border-radius:4mm;padding:4mm 5mm}.card.g{background:${TINT}}.card.x{border:1px dashed ${LINE}}.card h3{margin:0 0 2mm;font:700 11pt Fraunces,Georgia,serif}.card ul{margin:0;padding-left:4.5mm;font-size:8.9pt}.card li{margin-bottom:1.2mm}
  ol{margin:0;padding-left:5mm;font-size:8.8pt;color:${INK}cc}ol li{margin-bottom:1mm}.note{margin-top:5mm;border-left:3px solid ${A1};background:${TINT};padding:3mm 4mm;font-size:9.2pt;border-radius:0 3mm 3mm 0}
  .sign{display:grid;grid-template-columns:1fr 1fr;gap:20mm;margin-top:16mm;break-inside:avoid}.sign div{border-top:1.2px solid ${INK};padding-top:2mm;font-size:8.8pt;color:${INK}aa}.sign b{color:${INK}}
  .ft{margin:9mm 15mm 0;padding-top:3mm;border-top:1px solid ${LINE};font-size:8pt;color:${INK}88;display:flex;justify-content:space-between}
  </style></head><body><div class="pg">
  <div class="lh">${logo}<div class="co"><b>${brand}</b>${fw ? `<span class="by">BY BRANDITUDE GLOBAL</span><br>` : ""}${esc(addr)}<br>${esc(phone)} · ${esc(email)}<br>${fw ? "scale.branditudeglobal.com/restaurant" : "www.branditudeglobal.com"}</div></div>
  <div class="wrap"><div class="ttl"><h1 class="serif">Quotation<span>.</span></h1><div class="meta"><div><small>NUMBER</small><b>${qno}</b></div><div><small>DATE</small><b>${fmtDate(qt.created_at)}</b></div><div><small>VALID TILL</small><b>${fmtDate(qt.valid_till)}</b></div></div></div>
  <div class="parties"><div class="box to"><small>PREPARED FOR</small><b>${esc(qt.to_business || qt.to_name || "")}</b>${qt.to_business ? `<div>Attn: ${esc(qt.to_name || "")}</div>` : ""}<div>Mobile: ${esc(qt.to_phone || "")}</div></div>
    <div class="box"><small>PREPARED BY</small><b>${esc(by)}</b><div>${brand}${me.phone ? " · " + esc(me.phone) : ""}</div><div>${esc(phone)}</div></div></div>
  <table class="it"><thead><tr><th class="c" style="width:10mm">#</th><th>PRODUCT / PLAN</th><th class="c">BILLING</th><th class="c">QTY</th><th class="r">UNIT PRICE</th><th class="r">AMOUNT</th></tr></thead><tbody>${qt.lines.map(row).join("")}</tbody></table>
  <div class="sum"><div class="words">Amount in words<b>Rupees ${inWords(qt.total)} only</b>${recur.length ? `<div style="margin-top:2.5mm">Recurring: <b style="display:inline;font-size:9pt">${inr(sumOf(recur))}</b> ${yearly ? "per year" : "per month"}${once.length ? ` · One-time: <b style="display:inline;font-size:9pt">${inr(sumOf(once))}</b>` : ""}</div>` : ""}</div>
    <div class="tot"><div><span>Subtotal</span><span>${inr(qt.subtotal)}</span></div>${+qt.discount ? `<div><span>Discount (${esc(qt.coupon)})</span><span>−${inr(qt.discount)}</span></div>` : ""}<div><span>GST</span><span>${+qt.gst ? inr(qt.gst) : "Extra, if applicable"}</span></div><div class="g"><span>Total payable</span><b>${inr(qt.total)}</b></div></div></div>
  ${qt.note ? `<div class="note"><b>Note:</b> ${esc(qt.note)}</div>` : ""}
  <h2>What's included</h2>
  ${scope.map((x) => `<div class="sc"><div class="hd">${esc(x.name)}<span>${esc(cap(x.per))} · ${x.f.length} feature${x.f.length === 1 ? "" : "s"}</span></div><ul${x.f.length < 3 ? ' style="columns:1"' : ""}>${(x.f.length ? x.f : ["As described above"]).map((f) => `<li>${esc(f)}</li>`).join("")}</ul></div>`).join("")}
  <div class="two"><div class="card g"><h3>At no extra cost</h3><ul>${incl.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div><div class="card x"><h3>Charged only if used</h3><ul>${extras.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div></div>
  <div style="break-inside:avoid"><h2>Terms &amp; conditions</h2><ol>${terms.map((x) => `<li>${x}</li>`).join("")}</ol>
  <div class="sign"><div><b>Accepted by customer</b><br>Name, signature &amp; date</div><div style="text-align:right"><b>For ${brand}</b><br>${esc(by)}</div></div></div></div>
  <div class="ft"><span>${brand}${fw ? " by Branditude Global" : ""} · ${esc(phone)} · ${esc(email)}</span><span>${qno}</span></div></div>
  <script>window.onload=()=>setTimeout(()=>print(),700)<\/script></body></html>`);
  w.document.close();
}

/* ---------------------------------------------------------------- Sales challenge: big weekly progress bar for the chosen interns */
const chPct = (n, of) => Math.max(0, Math.min(100, Math.round((n / Math.max(1, of)) * 100)));
const chCheer = (n, of) => (n >= of ? "Target smashed! You're on the promotion track 🎉" : n === 0 ? "Let's get the first client today. You've got this 💪"
  : n / of < 0.5 ? "Good start. Keep the momentum going 🚀" : n / of < 0.8 ? "More than halfway there. Push on! 🔥" : "So close. Finish it this week! ⚡");
// Challenges are set here (Kunal, Dec 2026). A client counts only while its status is one of `counts` (paid sales), in the week it last moved there.
const CHALLENGES = [{
  title: "Sales challenge", starts: "2026-12-21", weeks: 3, per_week: 10, counts: ["continued"],
  people: ["444037b0-7bf0-4f36-ba1e-e1c7a0d0fa53", "b35da982-ad0c-4857-8ede-042017c593fa", "8739412f-4e5c-4f2a-a8a6-e442a47b226f", "5d32abc6-6b86-4626-9ab3-f6856d94533b", "f899c36f-f3d5-4a5b-8e10-b8d1205f9bbb"],
  reward: "You are among our top 5. We are trusting you with sales, so don't let us down! Hit 10 clients a week for 3 weeks in a row and your promotion is 100% confirmed, as per your internship letter: your stipend goes up to ₹4,000 after just 1 month instead of 2.",
  rule: "Fair play: if the target is missed 2 weeks in a row, you'll move to other work. Mark a client Continued only after they have paid: only paid sales count.",
}];
// progress per person and week, worked out from the clients and their status history the signed-in person can see
async function chProgress(only) {
  const t = todayIST(), out = [];
  for (const ch of CHALLENGES) {
    const end = addDays(ch.starts, ch.weeks * 7 - 1); if (t < ch.starts || t > addDays(end, 7)) continue;
    const people = ch.people.filter((p) => !only || p === only); if (!people.length) continue;
    const cl = await q(sb.from("in_clients").select("id,person_id,status").in("person_id", people).neq("status", "dropped"));
    const ids = cl.map((c) => c.id), logs = ids.length ? await q(sb.from("in_client_log").select("client_id,status,at").in("client_id", ids).in("status", ch.counts)) : [];
    const won = {}; logs.forEach((l) => { if (!won[l.client_id] || l.at > won[l.client_id]) won[l.client_id] = l.at; });
    const dayOf = (ts) => new Date(ts).toLocaleDateString("en-CA", { timeZone: IST });
    const count = (pid, a, b) => cl.filter((c) => c.person_id === pid && ch.counts.includes(c.status) && won[c.id] && dayOf(won[c.id]) >= a && dayOf(won[c.id]) <= b).length;
    const dow = new Date(t + "T12:00:00").getDay();
    for (const pid of people) out.push({ title: ch.title, per_week: ch.per_week, daily: Math.ceil(ch.per_week / 6), reward: ch.reward, rule: ch.rule, statuses: ch.counts, person_id: pid, name: nameOf(pid),
      today: dow === 0 ? null : count(pid, t, t),
      weeks: [...Array(ch.weeks)].map((_, w) => { const s = addDays(ch.starts, w * 7), e = addDays(s, 6); return { n: w + 1, start: s, end: e, done: count(pid, s, e), state: t > e ? "past" : t >= s ? "now" : "next" }; }) });
  }
  return out;
}
async function chBanner() {
  const box = $("#in-ch"); if (!box) return;
  const list = await chProgress(myId()); const c = list[0]; if (!c) { box.innerHTML = ""; return; }
  const wk = c.weeks.find((w) => w.state === "now") || c.weeks[c.weeks.length - 1], done = wk.done, left = Math.max(0, c.per_week - done);
  const daysLeft = wk.state === "now" ? Math.max(0, Math.round((new Date(wk.end + "T12:00:00") - new Date(todayIST() + "T12:00:00")) / 864e5) + 1) : 0;
  const streak = c.weeks.filter((w) => w.state === "past" && w.done >= c.per_week).length;
  box.innerHTML = `<div class="in-ch" role="region" aria-label="Sales challenge">
    <div class="in-ch-top"><span class="in-ch-tag">🏆 ${esc(c.title)} · Week ${wk.n} of ${c.weeks.length}</span><button class="btn sm in-ch-add" id="ch-add">${ico("plus")} Add client</button></div>
    <div class="in-ch-big"><b>${done}</b><span>/ ${c.per_week} clients this week</span></div>
    <div class="in-ch-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${c.per_week}" aria-valuenow="${done}"><i style="width:${chPct(done, c.per_week)}%"></i></div>
    <p class="in-ch-cheer">${chCheer(done, c.per_week)}${left && daysLeft ? ` <span>${left} to go · ${daysLeft} day${daysLeft > 1 ? "s" : ""} left</span>` : ""}</p>
    ${c.today !== null && wk.state === "now" ? `<div class="in-ch-today"><span>Today <b>${c.today} / ${c.daily}</b></span><div class="in-ch-bar sm"><i style="width:${chPct(c.today, c.daily)}%"></i></div></div>` : ""}
    <div class="in-ch-weeks">${c.weeks.map((w) => `<div class="${w.state}${w.done >= c.per_week ? " won" : ""}"><small>Week ${w.n}</small><b>${w.done >= c.per_week ? "✓ " : ""}${w.done}/${c.per_week}</b></div>`).join("")}<div class="next gift"><small>Reward</small><b>🎁</b></div></div>
    ${c.reward ? `<p class="in-ch-reward">${esc(c.reward)}</p>` : ""}${c.rule ? `<p class="in-ch-rule">${esc(c.rule)}</p>` : ""}
    ${streak ? `<p class="in-ch-rule">🔥 ${streak} week${streak > 1 ? "s" : ""} in a row so far.</p>` : ""}</div>`;
  $("#ch-add").onclick = () => go("clients");
}
async function chAdmin() {
  const box = $("#dh-ch"); if (!box) return;
  const list = await chProgress(); if (!list.length) return;
  box.innerHTML = `<div class="card" style="margin-bottom:14px"><h3 style="margin:0 0 2px">🏆 ${esc(list[0].title)}</h3><p class="small muted" style="margin:0 0 10px">${list[0].per_week} clients a week each · counts clients that reach: ${esc(list[0].statuses.map((s) => cst(s)[1]).join(", "))}</p>
    ${list.map((c) => { const wk = c.weeks.find((w) => w.state === "now") || c.weeks[c.weeks.length - 1];
      return `<div class="in-ch-adm"><b>${esc(c.name)}</b><div class="in-ch-bar sm"><i style="width:${chPct(wk.done, c.per_week)}%"></i></div><span class="small">${wk.done}/${c.per_week}${c.today !== null && wk.state === "now" ? ` · today ${c.today}` : ""}</span>
        <span class="small muted">${c.weeks.map((w) => `W${w.n} ${w.done >= c.per_week ? "✓" : w.done}`).join(" · ")}</span></div>`; }).join("")}</div>`;
}
/* ---------------------------------------------------------------- Interns choose extra roles, a day off and share a few details */
// Each role: key, name, icon, what they learn, and how it links to the job they joined for (web, AI or data; see trackOf)
const ROLES = [
  ["sales", "Sales", "📈", "Learn to pitch, handle objections and close real clients.", {
    web: "Talking to clients shows you what they really need from a website, so you build the right thing the first time.",
    ai: "Sales calls show you which daily jobs clients want automated. That's where good AI projects begin.",
    data: "You see how leads turn into paying clients, which is the data a business cares about most." }],
  ["social", "Social media management", "📱", "Learn content planning, posting, captions and reading insights for real brands.", {
    web: "A website needs visitors. Social media is how people find the sites you build, so you learn launch as well as code.",
    ai: "Planning, captions and replies are great places to use AI tools and automation on real accounts.",
    data: "Reach, engagement and clicks are live data. You learn to read them and suggest what to do next." }],
  ["ugc", "UGC creation", "🤳", "Learn hooks, scripting and being comfortable on camera.", {
    web: "Real people on a page build trust. You learn what content makes a website visitor stop and act.",
    ai: "You learn what makes a good script and hook, which helps you write better prompts and judge AI content.",
    data: "Try different hooks, compare the results and see what works. It's hands-on testing with real numbers." }],
  ["shoot", "Video shooting at client's place", "🎥", "Learn framing, lighting, sound and handling a live client shoot.", {
    web: "Good photos and videos lift any website. You also see the client's business up close before you build for it.",
    ai: "At a client's place you see how the work really happens, which helps you spot what can be automated.",
    data: "You see where a business's numbers come from: its customers, busy hours and best products." }],
  ["edit", "Video editing", "🎬", "Learn cuts, captions, pacing and what keeps people watching.", {
    web: "Website banners, product demos and launch videos all need editing, and it sharpens your eye for design.",
    ai: "Auto captions, voice and clip tools are changing editing fast. You learn them on real work.",
    data: "Watch time shows exactly where viewers leave. You edit, check the numbers and improve." }],
  ["legal", "Legal work for clients (form filling)", "📝", "Learn how businesses register and stay compliant, with forms like GST, FSSAI and Gumasta.", {
    web: "To take payments on a website, gateways like Razorpay ask for business documents such as GST. Knowing this helps you take a site fully live.",
    ai: "Forms and documents repeat a lot, so they're ideal to automate. First you learn how the process works.",
    data: "Forms need clean, correct data. You learn to collect, check and organise real business records." }],
  ["setup", "Setting up products", "🛠️", "Learn to take a client live: account setup, menus and products, testing and training their staff.", {
    web: "It's the last mile of development: setup, testing and handover, on software that clients really use.",
    ai: "You set up the systems that AI and automation plug into, and see what clients struggle with.",
    data: "Products, prices and categories are the base of every report. Set them up well and the data makes sense." }],
];
const trackOf = (team) => (/web|full.?stack|front|back.?end|develop/i.test(team || "") ? "web" : /\bai\b|automation/i.test(team || "") ? "ai" : /data|analyst/i.test(team || "") ? "data" : "");
const TRACK = {
  web: "A website is more than code. It also needs clients, content, promotion, payments and paperwork. Each role below supports the web development you joined for.",
  ai: "Good AI and automation starts with knowing how a business really works. Each role below supports the AI work you joined for.",
  data: "Numbers make sense when you know the business behind them. Each role below supports the data work you joined for.",
};
// Day-off options (Kunal, Dec 2026). An option disappears once its date has passed; with none left, only roles and details are asked.
const DAYS_OFF = ["2026-12-26", "2026-12-27"];
// Questions on the form now are in ASK; the others were removed (Kunal, 26 Dec 2026) but answers already given are kept and still shown to the admin.
const ASK = ["have"];
const PQ = [
  ["have", "What do you have with you?", ["Laptop", "Good camera phone", "Two-wheeler", "Mic or tripod"]],
  ["langs", "Languages you can talk to clients in", ["Hindi", "Marathi", "English"]],
  ["when", "When can you usually work?", ["Morning", "Afternoon", "Evening", "Weekends"]],
];
const PTXT = [["experience", "Experience"], ["learn", "Wants to learn"], ["link", "Link to work"]];
const roleName = (k) => ROLES.find((r) => r[0] === k)?.[1] || k;
const dayName = (d) => { const n = new Date(d + "T12:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" }); return d === todayIST() ? `Today, ${n}` : d === addDays(todayIST(), 1) ? `Tomorrow, ${n}` : n; };
// Choices are kept without a table of their own: roles and details as a note to the admin in in_feedback (newest one counts),
// the day off as a normal leave request, so the admin approves it in Leave & late requests.
const PICK_HEAD = "🙋 My role choices", PICK_REASON = "Day off picked on the portal";
const isPick = (f) => !f.to_person && f.body.startsWith(PICK_HEAD);
const pickText = (roles, d) => [PICK_HEAD, `Roles: ${roles.map(roleName).join(", ")}`, ...PQ.filter(([k]) => d[k].length).map(([k, l]) => `${l}: ${d[k].join(", ")}`),
  ...PTXT.filter(([k]) => d[k]).map(([k, l]) => `${l}: ${d[k].replace(/\s+/g, " ")}`)].join("\n");
function readPick(f) {
  const line = (l) => { const x = f.body.split("\n").find((y) => y.startsWith(l + ": ")); return x ? x.slice(l.length + 2) : ""; }, many = (l) => line(l).split(", ").filter(Boolean);
  return { person_id: f.from_person, roles: many("Roles").map((n) => ROLES.find((r) => r[1] === n)?.[0]).filter(Boolean), details: { ...Object.fromEntries(PQ.map(([k, l]) => [k, many(l)])), ...Object.fromEntries(PTXT.map(([k, l]) => [k, line(l)])) } };
}
async function pickCard(edit = false) {
  const box = $("#in-pick"); if (!box || !myId() || S.me.person.role !== "intern") return;
  const [notes, leaves] = await Promise.all([q(sb.from("in_feedback").select("*").eq("from_person", myId()).order("created_at", { ascending: false }).limit(200)),
    q(sb.from("in_requests").select("*").eq("person_id", myId()).eq("kind", "leave").order("created_at", { ascending: false }).limit(50))]);
  const f0 = notes.find(isPick), c = f0 && readPick(f0), rq = leaves.find((r) => r.reason === PICK_REASON && r.status !== "cancelled"), dayOff = rq?.day_from || "";
  if (c && !edit) {
    box.innerHTML = `<div class="card in-pick-done"><div class="grow"><b>✓ Your roles:</b> ${c.roles.map((r) => esc(roleName(r))).join(", ")}${dayOff >= todayIST() ? `<div class="small muted">Day off: ${dayName(dayOff)} · ${esc((RQS[rq.status] || [rq.status])[0])}${rq.admin_note ? ` · ${esc(rq.admin_note)}` : ""}</div>` : ""}</div><button class="btn sm" id="pk-edit">Change</button></div>`;
    $("#pk-edit").onclick = () => pickCard(true).catch((e) => toast(e.message, "error")); return;
  }
  const tr = trackOf(S.me.person.team), det = c?.details || {}, locked = rq?.status === "approved", days = locked ? [] : DAYS_OFF.filter((d) => d >= todayIST());
  const chip = (type, name, val, label, on) => `<label class="in-chip"><input type="${type}" name="${name}" value="${esc(val)}" ${on ? "checked" : ""}><span>${esc(label)}</span></label>`;
  box.innerHTML = `<form class="card in-pick" id="pk"><h2>Choose what you want to work on</h2>
    <p>${TRACK[tr] || "Each role below adds to the work you joined for."} Your main role${S.me.person.team ? `, <b>${esc(S.me.person.team)}</b>,` : ""} stays the same.</p>
    <p class="muted">Pick one or as many as you're comfortable with. You don't need to be an expert: you'll learn on real client work, and people who understand the whole project grow the fastest.</p>
    <fieldset><legend>Roles you're comfortable with</legend><div class="in-roles">${ROLES.map(([k, l, i, t, why]) => `<label class="in-role"><input type="checkbox" name="roles" value="${k}" ${c?.roles.includes(k) ? "checked" : ""}><span class="in-role-i" aria-hidden="true">${i}</span><span><b>${esc(l)}</b><small>${esc(t)}</small>${why[tr] ? `<small class="in-why"><b>How it helps your role:</b> ${esc(why[tr])}</small>` : ""}</span></label>`).join("")}</div></fieldset>
    ${days.length ? `<fieldset><legend>Which day do you want off?</legend><div class="in-chips">${days.map((d) => chip("radio", "day_off", d, dayName(d), dayOff === d)).join("")}${chip("radio", "day_off", "", "No day off needed", !!c && !dayOff)}</div><p class="small muted" style="margin:6px 0 0">Your pick goes to Kunal sir for approval. You'll see the answer here.</p></fieldset>` : ""}
    ${PQ.filter(([k]) => ASK.includes(k)).map(([k, l, o]) => `<fieldset><legend>${esc(l)}</legend><div class="in-chips">${o.map((x) => chip("checkbox", k, x, x, (det[k] || []).includes(x))).join("")}</div></fieldset>`).join("")}
    <div class="row" style="gap:8px;margin-top:14px"><button class="btn primary">Save my choices</button>${c ? `<button type="button" class="btn ghost" id="pk-x">Cancel</button>` : ""}</div></form>`;
  $("#pk-x") && ($("#pk-x").onclick = () => pickCard());
  $("#pk").onsubmit = async (e) => { e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector(".btn.primary");
    if (!f.getAll("roles").length) return toast("Choose at least one role", "error");
    if (days.length && !f.has("day_off")) return toast("Choose your day off", "error");
    b.disabled = true;
    try { const want = days.length ? f.get("day_off") : dayOff;
      if (want !== dayOff) {
        if (rq?.status === "pending") await rpc("in_request_cancel", { p_id: rq.id });
        if (want && !leaves.some((r) => r.id !== rq?.id && ["pending", "approved"].includes(r.status) && r.day_from <= want && r.day_to >= want))
          await rpc("in_request_create", { p: { kind: "leave", day_from: want, day_to: want, reason: PICK_REASON } });
      }
      await rpc("in_feedback_post", { p_people: [], p: { body: pickText(f.getAll("roles"), { ...Object.fromEntries(PQ.map(([k]) => [k, det[k] || []])), ...det, ...Object.fromEntries(ASK.map((k) => [k, f.getAll(k)])) }) } });
      toast("Saved. All the best!"); await pickCard(); box.scrollIntoView({ block: "nearest" });
    } catch (x) { toast(x.message, "error"); b.disabled = false; } };
}
async function vPicks(el) {
  const [people, notes, reqs] = await Promise.all([q(sb.from("in_people").select("id,name,team").eq("status", "active").eq("role", "intern").order("name")), q(sb.from("in_feedback").select("*").is("to_person", null).order("created_at", { ascending: false }).limit(1000)), q(sb.from("in_requests").select("person_id,day_from,status").eq("kind", "leave").eq("reason", PICK_REASON).neq("status", "cancelled").order("created_at", { ascending: false }))]);
  const list = notes.filter(isPick).map(readPick);   // newest first, so find() gives each intern's latest
  const of = (id) => list.find((c) => c.person_id === id), left = people.filter((p) => !of(p.id));
  el.innerHTML = `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 8px">Who picked what</h3>${ROLES.map(([k, l, i]) => { const who = people.filter((p) => of(p.id)?.roles.includes(k)); return `<div style="padding:5px 0">${i} <b>${esc(l)}</b> <span class="pill">${who.length}</span> <span class="small muted">${who.map((p) => esc(p.name)).join(", ")}</span></div>`; }).join("")}
      <p class="small" style="margin:10px 0 0">${left.length ? `<b>Not filled yet (${left.length}):</b> ${left.map((p) => esc(p.name)).join(", ")}` : "Everyone has filled it in ✓"}</p></div>
    ${people.length > left.length ? `<div class="table-wrap"><table><thead><tr><th>Intern</th><th>Extra roles</th><th>Day off</th><th>Details</th></tr></thead><tbody>${people.filter((p) => of(p.id)).map((p) => { const c = of(p.id), d = c.details || {}, r = reqs.find((x) => x.person_id === p.id);
      return `<tr><td><b>${esc(p.name)}</b><br><span class="small muted">${esc(p.team || "")}</span></td><td class="small">${c.roles.map((x) => esc(roleName(x))).join("<br>")}</td><td class="small">${r ? fmtShort(r.day_from) : "None"}${r ? `<br><span class="pill ${(RQS[r.status] || ["", ""])[1]}">${esc((RQS[r.status] || [r.status])[0])}</span>` : ""}</td>
        <td class="small">${PQ.filter(([k]) => d[k]?.length).map(([k, l]) => `<span class="muted">${esc(l)}</span> ${d[k].map(esc).join(", ")}<br>`).join("")}${d.experience ? `<span class="muted">Experience</span> ${esc(d.experience)}<br>` : ""}${d.learn ? `<span class="muted">Wants to learn</span> ${esc(d.learn)}<br>` : ""}${d.link ? `<a href="${esc(hrefOf(d.link))}" target="_blank" rel="noopener">Their work</a>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="small muted" style="margin-top:8px">Approve days off in Leave &amp; late requests.</p>` : ""}`;
}
/* ---------------------------------------------------------------- Interns (admin): list, attendance, progress & targets, leaderboard, college report */
async function vInterns() {
  const el = view(), iv = S.iv;
  el.innerHTML = `<div class="seg" role="group" aria-label="Interns view" style="margin-bottom:12px">${[["people", "Interns"], ["req", `Leave & late requests${S.reqN ? ` (${S.reqN})` : ""}`], ["att", "Attendance"], ["progress", "Progress & targets"], ["picks", "Roles & day off"], ["board", S.pts ? "Client leaderboard" : "Leaderboard"], ["college", "College report"]].map(([k, l]) => `<button type="button" data-iv="${k}" aria-pressed="${iv === k}">${l}</button>`).join("")}</div><div id="iv"></div>`;
  $$("[data-iv]", el).forEach((b) => (b.onclick = () => { S.iv = b.dataset.iv; vInterns(); }));
  const box = $("#iv");
  if (iv === "att") return vAtt(box);
  if (iv === "req") return vRequests(box);
  if (iv === "progress") return vProgress(box);
  if (iv === "picks") return vPicks(box);
  if (iv === "board") return vBoard(box);
  if (iv === "college") return vCollege(box);
  return vTeam(box);
}
async function vTeam(el) {
  const [list, cl] = await Promise.all([q(sb.from("in_people").select("*").order("status").order("name")), q(sb.from("in_clients").select("person_id,status"))]);
  S.team = list;
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px"><span class="muted">${list.filter((p) => p.status === "active" && p.role === "intern").length} active interns · ${list.filter((p) => p.role === "mentor").length} mentors</span><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="tm-groups">Groups</button><a class="btn" href="https://scale.branditudeglobal.com/assets/files/branditude-interns-template.xlsx" download>Excel template</a><label class="btn" for="tm-xl">Upload Excel</label><input id="tm-xl" type="file" accept=".xlsx,.xls,.csv" hidden><button class="btn primary" id="tm-add">${ico("plus")} Add intern or mentor</button></div></div>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Group</th><th>College</th><th class="num">Clients</th><th>Period</th><th>Login</th><th></th></tr></thead><tbody>
      ${list.map((p) => { const mine = cl.filter((c) => c.person_id === p.id); return `<tr style="${p.status === "active" ? "" : "opacity:.55"}"><td><b>${esc(p.name)}</b>${p.role === "mentor" ? ` <span class="pill info">Mentor</span>` : ""}<br><span class="small muted">${esc(p.email)}${p.phone ? " · " + esc(p.phone) : ""}</span>${p.mail_name ? `<br><span class="small">✉ ${esc(p.mail_name)}@team.branditudeglobal.com</span>` : ""}</td><td class="small">${esc(grpLabel(p.group_id) || "—")}${p.team ? `<br><span class="muted">${esc(p.team)}</span>` : ""}</td><td class="small">${esc(p.college)}</td>
        <td class="num"><button class="btn sm ghost" data-tm="clients" data-id="${p.id}">${mine.length}${mine.filter((c) => c.status === "continued").length ? ` · ${mine.filter((c) => c.status === "continued").length} ✓` : ""}</button></td>
        <td class="small">${fmtShort(p.start_date)} – ${p.end_date ? fmtShort(p.end_date) : "…"}</td><td class="small">${p.user_id ? "✓ Signed in" : "Not yet"}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-tm="task" data-id="${p.id}">Assign task</button> <button class="btn sm ghost" data-tm="edit" data-id="${p.id}">Edit</button></td></tr>`; }).join("")}</tbody></table></div>`
      : empty("Add your interns with their email. They sign in at interns.branditudeglobal.com with that email.")}`;
  $("#tm-add").onclick = () => personForm();
  $("#tm-groups").onclick = groupsForm;
  $("#tm-xl").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importSheet(f); };
  $$("[data-tm]", el).forEach((b) => (b.onclick = () => { const a = b.dataset.tm;
    if (a === "edit") return personForm(list.find((p) => p.id === b.dataset.id));
    if (a === "clients") { S.cp = b.dataset.id; S.cf = S.cdue = S.csrc = S.clate = ""; return go("clients"); }
    newTask({ to: b.dataset.id }); }));
}
function personForm(p) {
  formModal({ title: p ? p.name : "Add intern or mentor", submitLabel: "Save", values: p || { role: "intern", start_date: todayIST(), status: "active" },
    fields: [{ key: "name", label: "Name", required: true }, { key: "email", label: "Email (their login)", type: "email", required: true }, { key: "phone", label: "WhatsApp number" }, { key: "mail_name", label: "Portal email (before @team.branditudeglobal.com)", placeholder: "Leave empty to use their first name" },
      { key: "role", label: "Role", type: "select", options: [["intern", "Intern"], ["mentor", "Mentor / admin (can assign and review)"]] }, { key: "group_id", label: "Group", type: "select", options: [["", "No group"], ...S.groups.map((g) => [g.id, grpLabel(g.id)])] },
      { key: "team", label: "Team", placeholder: "Sales, Design, Video, Marketing…" }, { key: "college", label: "College" }, { key: "mentor_name", label: "Mentor (printed on the college report)" }, { key: "start_date", label: "Start date", type: "date" }, { key: "end_date", label: "End date", type: "date" },
      { key: "stipend", label: "Stipend per month (₹)", type: "number", min: 0 }, { key: "status", label: "Status", type: "select", options: [["active", "Active"], ["completed", "Completed"], ["left", "Left"]] }],
    onSave: async (v) => { const row = { name: v.name.trim(), email: v.email.trim().toLowerCase(), phone: (v.phone || "").replace(/\D/g, ""), role: v.role, team: v.team || "", college: v.college || "", mentor_name: v.mentor_name || "", mail_name: (v.mail_name || "").trim().toLowerCase() || null,
        group_id: v.group_id || null, start_date: v.start_date || todayIST(), end_date: v.end_date || null, stipend: +v.stipend || 0, status: v.status || "active" };
      try { p ? await q(sb.from("in_people").update(row).eq("id", p.id)) : await q(sb.from("in_people").insert(row)); }
      catch (x) { throw new Error(/in_people_mail/i.test(x.message) ? "That portal email name is taken or not allowed (use letters, numbers, dots)" : /duplicate|unique|already/i.test(x.message) ? "This email is already on the list" : x.message); }
      toast(p ? "Saved" : `Added. ${row.name} can now sign in at interns.branditudeglobal.com with ${row.email}`); S.people = await rpc("in_people_public"); vInterns();
      if (!p && row.phone) setTimeout(() => { const msg = `Hi ${row.name.split(" ")[0]}, welcome to Branditude! 🎉\n\nYour intern portal: https://interns.branditudeglobal.com\nSign in with: ${row.email}\nTap “Email me a sign-in link” the first time, then set a password.\n\nCheck in every day, send your daily report, and your tasks will be there. All the best!`;
        openModal(`<div class="modal-head"><h2>Tell ${esc(row.name.split(" ")[0])}</h2><button class="btn ghost" data-close>Close</button></div><p class="small" style="white-space:pre-wrap">${esc(msg)}</p><div class="modal-foot"><a class="btn wa" target="_blank" rel="noopener" href="${esc(waLink(row.phone, msg))}">Send on WhatsApp</a></div>`); }, 80); } });
}
// each intern: task progress and this month's sales target (clients to continue)
async function vProgress(el) {
  const m1 = S.month + "-01";
  const [people, tasks, board, targets] = await Promise.all([q(sb.from("in_people").select("id,name,group_id").eq("status", "active").eq("role", "intern").order("name")), q(sb.from("in_tasks").select("person_id,status,due_date")),
    rpc("in_client_board", { p_month: m1 }), q(sb.from("in_targets").select("*").eq("month", m1))]);
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="pg-m" value="${S.month}" style="width:auto" aria-label="Month"><span class="small muted">Sales target = clients to bring to "Continued" this month. Type a number to set it.</span></div>
    <div class="table-wrap"><table><thead><tr><th>Intern</th><th>Group</th><th class="num">Pending</th><th class="num">In progress</th><th class="num">Overdue</th><th class="num">Completed</th><th>Tasks done</th><th class="num">Target</th><th class="num">Continued</th></tr></thead><tbody>
    ${people.map((p) => { const t = tasks.filter((x) => x.person_id === p.id), c = (k) => t.filter((x) => kindOf(x) === k).length, pct = t.length ? Math.round((c("completed") / t.length) * 100) : 0, b = board.find((r) => r.person_id === p.id) || {}, tg = targets.find((x) => x.person_id === p.id)?.clients || "";
      return `<tr><td><b>${esc(p.name)}</b></td><td class="small">${esc(grpLabel(p.group_id) || "—")}</td><td class="num">${c("pending")}</td><td class="num">${c("in_progress")}</td><td class="num" style="${c("overdue") ? "color:var(--bad);font-weight:700" : ""}">${c("overdue")}</td><td class="num">${c("completed")}</td>
        <td style="min-width:120px"><div class="in-bar"><span style="width:${pct}%"></span></div><span class="small muted">${pct}%</span></td>
        <td class="num"><input type="number" min="0" max="1000" value="${tg}" data-tg="${p.id}" style="width:70px" aria-label="Target for ${esc(p.name)}"></td><td class="num"><b>${b.continued || 0}</b>${tg ? `<span class="small muted"> / ${tg}</span>` : ""}</td></tr>`; }).join("") || `<tr><td colspan="9" class="muted">No interns yet.</td></tr>`}</tbody></table></div>`;
  $("#pg-m").onchange = (e) => { S.month = e.target.value; vProgress(el); };
  $$("[data-tg]", el).forEach((i) => (i.onchange = async () => { try { await q(sb.from("in_targets").upsert({ person_id: i.dataset.tg, month: m1, clients: Math.max(0, +i.value || 0) })); toast("Target saved"); } catch (x) { toast(x.message, "error"); } }));
}
async function vBoard(el) {
  const rows = await rpc("in_client_board", { p_month: S.month + "-01" });
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="lb-m" value="${S.month}" style="width:auto" aria-label="Month"><span class="small muted">Ranked by clients who moved forward with Branditude (Continued) because of each intern</span></div>
    ${rows.length ? `<div class="in-board">${rows.map((r, i) => `<div class="card in-rank"><span class="in-pos">${i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span><div class="grow"><b>${esc(r.name)}</b><div class="small muted">${r.group_no ? "Group " + r.group_no + " · " : ""}${r.clients} clients · ${r.continued_all} continued in total${r.target ? ` · target ${r.target} this month` : ""}</div></div><b class="in-pts">${r.continued}</b></div>`).join("")}</div>` : empty("No interns yet.")}`;
  $("#lb-m").onchange = (e) => { S.month = e.target.value; vBoard(el); };
}

/* ---------------------------------------------------------------- Calendar (admin): meetings, WhatsApp reminders, daily work */
const dtLocal = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const MST = { scheduled: ["Scheduled", "good"], change_requested: ["Waiting for guest to approve new time", "warn"], guest_suggesting: ["Guest is suggesting a time", "warn"], guest_suggested: ["Guest suggested a time", "warn"], cancelled: ["Cancelled", ""], done: ["Done", "info"] };
async function vCalendar() {
  const el = view(), d = S.day, from = addDays(d, -3), to = addDays(d, 10);
  const tpls = await q(sb.from("wa_templates").select("name,status").like("name", "in\\_meeting%")).catch(() => []);
  const tplOk = tpls.filter((t) => t.status === "approved").length;
  const [meets, agenda] = await Promise.all([q(sb.from("in_meetings").select("*").gte("starts_at", from + "T00:00:00+05:30").lte("starts_at", to + "T23:59:59+05:30").order("starts_at")),
    (d === todayIST() ? rpc("in_agenda_carry").catch(() => 0) : Promise.resolve(0)).then(() => myTasksQ(d))]);
  const dayM = meets.filter((m) => new Date(m.starts_at).toLocaleDateString("en-CA", { timeZone: IST }) === d), next = meets.filter((m) => new Date(m.starts_at) > new Date() && m.status !== "cancelled").slice(0, 6);
  const strip = Array.from({ length: 7 }, (_, i) => addDays(d, i - 3));
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px"><div class="row" style="gap:6px"><button class="btn sm" data-dd="-7">‹</button><input type="date" id="cal-d" value="${d}" style="width:auto"><button class="btn sm" data-dd="7">›</button>${d !== todayIST() ? `<button class="btn sm ghost" id="cal-t">Today</button>` : ""}</div>
      <button class="btn primary" id="cal-new">${ico("plus")} Book meeting</button></div>
    ${tpls.length && tplOk < tpls.length ? `<div class="card" style="margin-bottom:10px;border-color:#f1c27d;background:#fff8ec"><b>WhatsApp auto-messages are waiting for Meta.</b> <span class="small">${tplOk} of ${tpls.length} meeting message formats approved (reminders, running late, time change). Until then they wait in the queue. Check in <a href="#rules">Rules</a>.</span></div>` : ""}
    <div class="in-week">${strip.map((x) => { const n = meets.filter((m) => new Date(m.starts_at).toLocaleDateString("en-CA", { timeZone: IST }) === x && m.status !== "cancelled").length;
      return `<button class="${x === d ? "on" : ""} ${x === todayIST() ? "today" : ""}" data-day="${x}"><span>${WD[new Date(x + "T12:00").getDay()]}</span><b>${+x.slice(8)}</b>${n ? `<i>${n}</i>` : ""}</button>`; }).join("")}</div>
    <div class="in-dash" style="margin-top:12px"><div class="card"><h3 style="margin:0 0 8px">Meetings · ${fmtDate(d)}</h3>${dayM.length ? dayM.map(mCard).join("") : `<p class="muted small">No meetings on this day.</p>`}
        ${next.length ? `<h4 style="margin:16px 0 6px">Coming up</h4>${next.map((m) => `<div class="small" style="padding:3px 0">${new Date(m.starts_at).toLocaleString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} · <b>${esc(m.title)}</b>${m.with_name ? " · " + esc(m.with_name) : ""}</div>`).join("")}` : ""}</div>
      <div class="card"><h3 style="margin:0 0 2px">My schedule & tasks · ${fmtShort(d)}</h3><p class="small muted" style="margin:0 0 8px">✓ Done, or ✗ Not done to move it on. A task under a block moves to the next day that block runs; other tasks move to the next working day. Unmarked tasks move by themselves.</p>
        <div id="cal-my">${myTasksHtml(agenda, d)}</div>
        <p class="small muted" style="margin-top:10px">Meeting reminders on WhatsApp: you get one 2½ hours before (with Keep / Change time buttons) and your guest gets one 2 hours before, from the Branditude number.</p></div></div>`;
  $("#cal-d").onchange = (e) => { S.day = e.target.value || todayIST(); vCalendar(); };
  $$("[data-dd]", el).forEach((b) => (b.onclick = () => { S.day = addDays(S.day, +b.dataset.dd); vCalendar(); }));
  $$("[data-day]", el).forEach((b) => (b.onclick = () => { S.day = b.dataset.day; vCalendar(); }));
  $("#cal-t") && ($("#cal-t").onclick = () => { S.day = todayIST(); vCalendar(); });
  $("#cal-new").onclick = () => meetingForm();
  wireMyTasks($("#cal-my"), d, () => vCalendar());
  $$("[data-mt]", el).forEach((b) => (b.onclick = () => meetingAction(b.dataset.mt, meets.find((m) => m.id === b.dataset.id))));
}
function mCard(m) {
  const st = MST[m.status] || [m.status, ""];
  return `<div class="in-mt st-${m.status}"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><div><b>${tIST(m.starts_at)} · ${esc(m.title)}</b><div class="small muted">${m.with_name ? "With " + esc(m.with_name) : ""}${m.with_phone ? " · " + esc(m.with_phone) : ""}${m.place ? " · " + esc(m.place) : ""} · ${m.minutes} min</div></div><span class="pill ${st[1]}">${st[0]}</span></div>
    ${m.notes ? `<p class="small" style="margin:6px 0 0;white-space:pre-wrap">${esc(m.notes)}</p>` : ""}
    ${m.new_starts_at ? `<p class="small" style="margin:6px 0 0">Asked to move to <b>${new Date(m.new_starts_at).toLocaleString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</b>: ${esc(m.change_reason)}</p>` : ""}
    ${m.guest_reply ? `<p class="small" style="margin:6px 0 0"><b>${esc(m.with_name || "Guest")} suggested:</b> ${esc(m.guest_reply)}</p>` : ""}
    ${m.late_sent_at ? `<p class="small muted" style="margin:6px 0 0">Running-late message sent (${m.late_min} min) at ${tIST(m.late_sent_at)}</p>` : ""}
    ${m.status === "cancelled" || m.person_id ? "" : `<p class="small muted" style="margin:6px 0 0">📲 Auto WhatsApp: ${m.with_phone ? `guest 2 h before ${m.rem_guest_at ? `<b>sent ${tIST(m.rem_guest_at)}</b>` : `at ${tIST(new Date(new Date(m.starts_at) - 2 * 36e5).toISOString())}`}` : "no guest number"} · you 2½ h before ${m.rem_owner_at ? `<b>sent ${tIST(m.rem_owner_at)}</b>` : `at ${tIST(new Date(new Date(m.starts_at) - 2.5 * 36e5).toISOString())}`}</p>`}
    ${m.person_id && m.status === "scheduled" ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" data-mt="meet" data-id="${m.id}">Change time</button><button class="btn sm ghost" data-mt="done" data-id="${m.id}">Done</button><button class="btn sm ghost" data-mt="cancel" data-id="${m.id}">Cancel</button></div>`
      : m.status === "cancelled" || m.status === "done" ? "" : `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" data-mt="late" data-id="${m.id}">I'm running late</button><button class="btn sm" data-mt="change" data-id="${m.id}">Change time</button><button class="btn sm ghost" data-mt="edit" data-id="${m.id}">Edit</button><button class="btn sm ghost" data-mt="done" data-id="${m.id}">Done</button><button class="btn sm ghost" data-mt="cancel" data-id="${m.id}">Cancel</button></div>`}</div>`;
}
function meetingForm(m) {
  formModal({ title: m ? "Edit meeting" : "Book a meeting", submitLabel: m ? "Save" : "Book meeting",
    values: m ? { ...m, starts_at: dtLocal(m.starts_at) } : { starts_at: S.day + "T11:00", minutes: 30 },
    fields: [{ key: "title", label: "Meeting about", required: true, full: true }, { key: "with_name", label: "With (name)" }, { key: "with_phone", label: "Their WhatsApp number", help: "They get a reminder 2 hours before" },
      { key: "starts_at", label: "Date & time", type: "datetime-local", required: true }, { key: "minutes", label: "Duration (minutes)", type: "number", min: 5 },
      { key: "place", label: "Place or video link", full: true }, { key: "notes", label: "Notes", type: "textarea", full: true }],
    onSave: async (v) => { const row = { title: v.title, with_name: v.with_name || "", with_phone: (v.with_phone || "").replace(/[^\d+]/g, ""), starts_at: new Date(v.starts_at).toISOString(), minutes: v.minutes || 30, place: v.place || "", notes: v.notes || "" };
      if (!m && new Date(row.starts_at) < new Date()) throw new Error("Choose a time in the future");
      if (m) { if (row.starts_at !== new Date(m.starts_at).toISOString()) Object.assign(row, { rem_guest_at: null, rem_owner_at: null }); await q(sb.from("in_meetings").update(row).eq("id", m.id)); }
      else await q(sb.from("in_meetings").insert(row));
      S.day = new Date(row.starts_at).toLocaleDateString("en-CA", { timeZone: IST }); toast(m ? "Saved" : "Meeting booked. Reminders go out on WhatsApp."); vCalendar();
      if (S.meetsOk) { const a = new Date(row.starts_at), z = +a + row.minutes * 6e4, near = await q(sb.from("in_meetings").select("with_name,starts_at,minutes").not("person_id", "is", null).eq("status", "scheduled").gte("starts_at", new Date(+a - 36e5).toISOString()).lte("starts_at", new Date(z).toISOString())).catch(() => []);
        const hit = near.find((x) => +new Date(x.starts_at) < z && +new Date(x.starts_at) + x.minutes * 6e4 > +a); if (hit) toast(`This overlaps ${hit.with_name}'s weekly meet at ${tIST(hit.starts_at)}. Move one of them.`, "error"); } } });
}
async function meetingAction(a, m) {
  try {
    if (a === "edit") return meetingForm(m);
    if (a === "meet") return meetForm({ id: m.person_id, name: m.with_name }, m, vCalendar);
    if (a === "late") return formModal({ title: `Running late for ${m.with_name || "the meeting"}`, submitLabel: "Send on WhatsApp", values: { minutes: 15 },
      fields: [{ key: "minutes", label: "How many minutes late?", type: "number", min: 1, required: true }, { key: "reason", label: "Reason", required: true, placeholder: "of heavy traffic on Wardha Road" }],
      extraFoot: `<span class="small muted" style="margin-right:auto">Sent as: “I am running about N minutes late for our meeting because …. Sorry for the delay.”</span>`,
      onSave: async (v) => { await rpc("in_meeting_late", { p_meeting: m.id, p_minutes: +v.minutes, p_reason: v.reason }); toast("Message queued to " + (m.with_name || "the guest")); vCalendar(); } });
    if (a === "change") return formModal({ title: "Change meeting time", submitLabel: m.with_phone ? "Ask guest on WhatsApp" : "Change time", values: { at: dtLocal(m.starts_at) },
      fields: [{ key: "at", label: "New date & time", type: "datetime-local", required: true }, { key: "reason", label: "Reason (sent to the guest)", required: true }],
      onSave: async (v) => { await rpc("in_meeting_change", { p_meeting: m.id, p_new: new Date(v.at).toISOString(), p_reason: v.reason }); toast(m.with_phone ? "Asked the guest. You'll get their answer on WhatsApp." : "Time changed"); vCalendar(); } });
    if (a === "done" || a === "cancel") { if (a === "cancel" && !(await confirmBox("Cancel this meeting?", m.person_id ? "It disappears from the intern's portal too." : "No more reminders will go out. Tell the guest yourself if needed.", "Cancel meeting", { danger: true }))) return;
      await q(sb.from("in_meetings").update({ status: a === "done" ? "done" : "cancelled" }).eq("id", m.id)); vCalendar(); }
  } catch (x) { toast(x.message, "error"); }
}

/* ---------------------------------------------------------------- Rules (admin): check-in timing, office location, Growth Plan link, WhatsApp */
async function vRules() {
  const el = view(), r = await rpc("in_rules"), team = S.me.manager && !myId() || true;
  let biz = []; try { biz = await q(sb.from("businesses").select("id,name").order("name").limit(500)); } catch {}
  el.innerHTML = `<div class="in-dash"><div class="card"><h3 style="margin-top:0">Check-in timing</h3>
      <div class="fields"><div class="field"><label for="ru-s">Office starts</label><input id="ru-s" type="time" value="${r.shift_start}"></div><div class="field"><label for="ru-e">Office ends</label><input id="ru-e" type="time" value="${r.shift_end}"></div>
        <div class="field"><label for="ru-g">On time if checked in within (minutes)</label><input id="ru-g" type="number" min="0" max="240" value="${r.grace}"></div></div>
      <div class="field"><label>Working days</label><div class="chips" id="ru-wd">${WD.map((w, i) => `<button type="button" class="chip" data-wd="${i}" aria-pressed="${r.workdays.includes(i)}">${w}</button>`).join("")}</div></div>
      <h4 style="margin:14px 0 6px">Office location</h4><label class="check"><input type="checkbox" id="ru-geo" ${r.geo_on ? "checked" : ""} ${r.linked ? "" : "disabled"}> Office check-in only within the office area</label>
      <div class="fields"><div class="field"><label for="ru-lat">Latitude</label><input id="ru-lat" value="${r.geo_lat ?? ""}" ${r.linked ? "" : "disabled"}></div><div class="field"><label for="ru-lng">Longitude</label><input id="ru-lng" value="${r.geo_lng ?? ""}" ${r.linked ? "" : "disabled"}></div>
        <div class="field"><label for="ru-rad">Area (metres)</label><input id="ru-rad" type="number" min="30" max="5000" value="${r.geo_radius}" ${r.linked ? "" : "disabled"}></div></div>
      ${r.linked ? `<button class="btn sm" id="ru-here" type="button">📍 Use my current location as the office</button>` : `<p class="small muted">Link the Growth Plan attendance module to use the office location rule.</p>`}
      <h4 style="margin:14px 0 6px">WhatsApp to admin</h4><div class="fields"><div class="field"><label for="ru-an">Admin name</label><input id="ru-an" value="${esc(r.admin_name || "")}"></div><div class="field"><label for="ru-ap">Admin WhatsApp</label><input id="ru-ap" value="${esc(r.admin_phone || "")}"></div>
        <div class="field"><label for="ru-st">Daily summary at</label><input id="ru-st" type="time" value="${r.summary_time || "19:30"}"></div></div>
      <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary" id="ru-save">Save rules</button></div></div>
    ${r.linked ? `<div class="card"><h3 style="margin-top:0">Late & early passes</h3><p class="small muted">Saved in the Growth Plan attendance module (${esc(r.business_name || "")}). Anything beyond the passes needs your approval: interns request it in the portal (Interns → Leave & late requests).</p>
      <div class="fields"><div class="field"><label for="pz-g">Grace (minutes, not counted at all)</label><input id="pz-g" type="number" min="0" max="120" value="${r.grace}"></div>
        <div class="field"><label for="pz-1m">Short pass: up to … min</label><input id="pz-1m" type="number" min="1" value="${r.t1_min}"></div><div class="field"><label for="pz-1d">… on how many days a month</label><input id="pz-1d" type="number" min="0" max="31" value="${r.t1_days}"></div>
        <div class="field"><label for="pz-2m">Long pass: up to … min</label><input id="pz-2m" type="number" min="1" value="${r.t2_min}"></div><div class="field"><label for="pz-2d">… on how many days a month</label><input id="pz-2d" type="number" min="0" max="31" value="${r.t2_days}"></div></div>
      <label class="check"><input type="checkbox" id="pz-e" ${r.early_passes ? "checked" : ""}> The same passes apply to leaving early (counted separately)</label>
      <div class="modal-foot" style="justify-content:flex-start"><button class="btn primary" id="pz-save" type="button">Save passes</button></div></div>` : ""}
    <div class="card"><h3 style="margin-top:0">Growth Plan attendance module</h3>
      ${r.linked ? `<p>Linked to <b>${esc(r.business_name || "")}</b>. Every intern is a staff member there; check-ins are written to its attendance, and its shift time, grace and office location are used here. Changes in either place show in both.</p>` : `<p class="muted">Not linked yet. Link Branditude's own business so interns' attendance uses the Growth Plan staff-attendance module (QR, location, salary reports).</p>`}
      <div class="row" style="gap:6px;flex-wrap:wrap"><select id="ru-biz" style="flex:1;min-width:200px"><option value="">Not linked</option>${biz.map((b) => `<option value="${b.id}" ${b.id === r.business_id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select><button class="btn" id="ru-link">${r.linked ? "Change link" : "Link"}</button></div>
      ${biz.length ? "" : `<p class="small muted">Only a Branditude team login can link the module.</p>`}
      ${!r.linked && biz.length ? `<p class="small" style="margin:10px 0 4px">No Branditude business in Growth Plan yet?</p><button class="btn primary" id="ru-make" type="button">＋ Create “Branditude Global” and link it</button>` : ""}
      <h3 style="margin:20px 0 6px">WhatsApp messages</h3><p class="small muted">Sent from the Branditude number. Meta must approve each message format once.</p><div id="ru-wa"><div class="loading"><span class="spinner"></span></div></div>
      <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><button class="btn sm" id="ru-sub">Send formats to Meta for approval</button><button class="btn sm ghost" id="ru-ref">Check approval</button></div></div></div>`;
  $$("[data-wd]", el).forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true")));
  $("#ru-here") && ($("#ru-here").onclick = async () => { const p = await where(); if (!p) return toast("Allow location first", "error"); $("#ru-lat").value = p.lat.toFixed(6); $("#ru-lng").value = p.lng.toFixed(6); $("#ru-geo").checked = true; });
  $("#ru-save").onclick = async (e) => { e.target.disabled = true;
    try { await rpc("in_rules_save", { p: { shift_start: $("#ru-s").value, shift_end: $("#ru-e").value, grace: $("#ru-g").value, workdays: $$("[data-wd][aria-pressed=true]", el).map((c) => +c.dataset.wd),
        admin_name: $("#ru-an").value, admin_phone: $("#ru-ap").value, summary_time: $("#ru-st").value, ...(r.linked ? { geo_on: $("#ru-geo").checked, geo_lat: $("#ru-lat").value, geo_lng: $("#ru-lng").value, geo_radius: $("#ru-rad").value } : {}) } });
      toast(r.linked ? "Rules saved here and in the Growth Plan attendance module" : "Rules saved"); vRules(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } };
  $("#pz-save") && ($("#pz-save").onclick = async (e) => { e.target.disabled = true;
    try { await rpc("in_passes_save", { p: { passes: true, grace: $("#pz-g").value, t1_min: $("#pz-1m").value, t1_days: $("#pz-1d").value, t2_min: $("#pz-2m").value, t2_days: $("#pz-2d").value, early_passes: $("#pz-e").checked, makeup: false } });
      toast("Passes saved here and in the Growth Plan attendance module"); vRules(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  $("#ru-make") && ($("#ru-make").onclick = async (e) => { if (!(await confirmBox("Create Branditude Global in Growth Plan?", "It's used for interns' attendance: every intern becomes a staff member there and check-ins are saved in its attendance module.", "Create and link"))) return;
    e.target.disabled = true; try { const x = await rpc("in_make_attendance_business", { p_name: "Branditude Global" }); toast(`Linked to ${x.business_name}. ${x.staff_added} interns added as staff.`); vRules(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  $("#ru-link").onclick = async (e) => { e.target.disabled = true; try { const x = await rpc("in_link_business", { p_business: $("#ru-biz").value || null }); toast(x.linked ? `Linked. ${x.staff_added} interns added as staff.` : "Unlinked"); vRules(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } };
  const fn = async (action) => { const { data, error } = await sb.functions.invoke("in-notify", { body: { action } }); if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); } return data; };
  const WAN = { in_task_assigned: "Task assigned (to intern)", in_task_due: "Deadline tomorrow (to intern)", in_daily_summary: "Daily summary (to admin)", in_client_won: "Client continued (to admin)",
    in_meeting_guest: "Meeting reminder (to guest, 2 h before)", in_meeting_owner: "Meeting reminder (to you, 2½ h before)", in_meeting_change: "Time change request (to guest)", in_meeting_late: "Running late (to guest)", in_meeting_update: "Guest's answer (to you)" };
  const paintWa = (list) => { $("#ru-wa").innerHTML = list.map((t) => `<div class="row small" style="justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--line)"><span>${esc(WAN[t.name] || t.title || t.name)}</span><span class="pill ${t.status === "approved" ? "good" : t.status === "rejected" ? "bad" : "warn"}" title="${esc(t.reason || "")}">${t.status === "approved" ? "Approved" : t.status === "rejected" ? "Rejected" : t.status === "submitted" ? "With Meta" : "Not sent yet"}</span></div>`).join(""); };
  q(sb.from("wa_templates").select("name,title,status,reject_reason").like("name", "in\\_%").order("name")).then((l) => paintWa(l.map((t) => ({ ...t, reason: t.reject_reason })))).catch(() => ($("#ru-wa").innerHTML = ""));
  $("#ru-sub").onclick = async (e) => { e.target.disabled = true; try { const r2 = await fn("submit"); const bad = r2.results.filter((x) => x.error); toast(bad.length ? `${bad.length} not accepted: ${bad[0].error}` : "Sent to Meta. Approval usually takes a few minutes to a day.", bad.length ? "error" : undefined); vRules(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } };
  $("#ru-ref").onclick = async (e) => { e.target.disabled = true; try { paintWa((await fn("status")).templates); } catch (x) { toast(x.message, "error"); } e.target.disabled = false; };
}

/* ---------------------------------------------------------------- Weekly meets: every intern's one-to-one with Kunal.
   Admin sets days and hours, schedules the week and moves meets; interns see theirs and switch to another free time. */
const mondayOf = (d) => addDays(d, -((dowOf(d) + 6) % 7));
const meetDay = (d) => new Date(d + "T12:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" });
const meetAt = (m) => `${meetDay(dayIST(m.starts_at))}, ${tIST(m.starts_at)}`;
const placeHtml = (p) => (/^https?:\/\/\S+$/i.test(p) ? `<a href="${esc(p)}" target="_blank" rel="noopener">Join video call</a>` : esc(p));
async function meetNext() {
  const m = (await rpc("in_meet_mine")).meets.find((x) => x.status === "scheduled" && +new Date(x.starts_at) + x.minutes * 6e4 > Date.now());
  return m ? `<a class="card in-alert" href="#meets" style="margin-bottom:14px;text-decoration:none;color:inherit"><span class="in-ai">🤝</span><span class="grow"><b>Weekly meet with Kunal sir</b><br><span class="small">${meetAt(m)} · ${m.minutes} min${m.place && !/^https?:/i.test(m.place) ? " · " + esc(m.place) : ""}</span></span><span class="muted">›</span></a>` : "";
}
async function vMeets() {
  if (isMgr()) return vMeetsAdmin();
  const el = view(), { meets } = await rpc("in_meet_mine");
  el.innerHTML = `<div class="card" style="margin-bottom:12px"><h2 style="margin:0 0 4px">Weekly meet with Kunal sir</h2><p class="small muted" style="margin:0">Only you and Kunal sir. Share your updates, problems and challenges, and ask anything you want to ask. If the time doesn't suit you, switch to another free one.</p></div>
    ${meets.map((m) => { const live = m.status === "scheduled" && new Date(m.starts_at) > new Date();
      return `<article class="card" style="padding:14px;margin-bottom:10px"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><div><b>${meetAt(m)}</b><div class="small muted">${m.minutes} minutes${m.place ? " · " + placeHtml(m.place) : ""}</div></div>
        <span class="pill ${m.status === "done" ? "info" : live ? "good" : ""}">${m.status === "done" ? "Done" : live ? (m.moved ? "Switched" : "Scheduled") : "Time passed"}</span></div>
        ${live ? m.free.length ? `<button class="btn sm" data-sw="${m.id}" style="margin-top:10px">Switch time</button>` : `<p class="small muted" style="margin:10px 0 0">No other free time this week. If you can't make it, tell Kunal sir.</p>` : ""}</article>`; }).join("") || empty("Your next meet isn't scheduled yet. It will show here with the day and time.")}`;
  $$("[data-sw]", el).forEach((b) => (b.onclick = () => { const m = meets.find((x) => x.id === b.dataset.sw), days = [...new Set(m.free.map(dayIST))]; let pick = "";
    const box = openModal(`<div class="modal-head"><h2>Switch time</h2><button class="btn ghost" data-close>Close</button></div><p class="muted" style="margin-top:-4px">Now: ${meetAt(m)}. Choose a free time:</p>
      ${days.map((d) => `<h4 style="margin:12px 0 6px">${meetDay(d)}</h4><div class="row" style="gap:6px;flex-wrap:wrap">${m.free.filter((f) => dayIST(f) === d).map((f) => `<button type="button" class="chip" aria-pressed="false" data-at="${f}">${tIST(f)}</button>`).join("")}</div>`).join("")}
      <p class="err" role="alert" id="sw-err"></p><div class="modal-foot"><button class="btn primary" id="sw-ok" disabled>Switch</button></div>`);
    $$("[data-at]", box).forEach((c) => (c.onclick = () => { pick = c.dataset.at; $$("[data-at]", box).forEach((x) => x.setAttribute("aria-pressed", x === c)); $("#sw-ok", box).disabled = false; }));
    $("#sw-ok", box).onclick = async (e) => { e.target.disabled = true; try { const r = await rpc("in_meet_switch", { p_meet: m.id, p_at: pick }); closeModal(); toast(`Switched to ${meetAt(r)}`); vMeets(); } catch (x) { $("#sw-err", box).textContent = x.message; e.target.disabled = false; } };
  }));
}
function meetForm(p, m, again) {
  const l = m && new Date(m.starts_at).toLocaleString("sv-SE", { timeZone: IST }).slice(0, 16).replace(" ", "T");
  formModal({ title: `${m ? "Change" : "Book"} meet with ${p.name}`, submitLabel: m ? "Change time" : "Book", values: { at: l || "", minutes: m?.minutes || S.meetMin || 30 },
    fields: [{ key: "at", label: "Date & time", type: "datetime-local", required: true }, { key: "minutes", label: "Minutes (30 to 60)", type: "number", min: 30, required: true }],
    onSave: async (v) => { await rpc("in_meet_set", { p_meet: m?.id || null, p_person: p.id, p_at: new Date(v.at + ":00+05:30").toISOString(), p_minutes: v.minutes }); toast("Saved. It shows on the intern's portal."); again(); } });
}
async function vMeetsAdmin() {
  const el = view(), now = mondayOf(todayIST()); S.meetWeek = S.meetWeek || now;
  const r = await rpc("in_meet_board", { p_week: S.meetWeek }), c = r.settings; S.meetMin = c.minutes;
  const none = r.people.filter((p) => !p.meets.length), set = c.windows.length > 0, past = r.week < now;
  const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3), fits = c.windows.reduce((n, w) => n + Math.floor((mins(w.to) - mins(w.from)) / c.minutes), 0);
  const winRow = (w = {}) => `<div class="row mw" style="gap:6px;margin-bottom:6px;flex-wrap:wrap"><select class="mw-d" style="width:auto" aria-label="Day">${r.office.days.map((d) => `<option value="${d}" ${w.dow === d ? "selected" : ""}>${WD[d]}</option>`).join("")}</select>
    <input class="mw-f" type="time" style="width:auto" aria-label="From" min="${r.office.from}" max="${r.office.to}" value="${w.from || ""}"><span class="muted">to</span><input class="mw-t" type="time" style="width:auto" aria-label="To" min="${r.office.from}" max="${r.office.to}" value="${w.to || ""}"><button type="button" class="btn sm ghost mw-x" aria-label="Remove">✕</button></div>`;
  const row = (p) => (p.meets.length ? p.meets : [null]).map((m) => { const open = m?.status === "scheduled", up = open && new Date(m.starts_at) > new Date();
    return `<tr><td><b>${esc(p.name)}</b></td><td>${m ? `${meetAt(m)} <span class="muted small">· ${m.minutes} min</span>${m.moved_from ? `<div class="small muted">Intern switched from ${meetAt({ starts_at: m.moved_from })}</div>` : ""}${m.clash ? `<div class="small" style="color:var(--bad)">Overlaps “${esc(m.clash)}”</div>` : ""}` : `<span class="muted">Not scheduled</span>`}</td>
      <td>${m ? `<span class="pill ${m.status === "done" ? "info" : up ? "good" : "warn"}">${m.status === "done" ? "Done" : up ? "Scheduled" : "Mark done?"}</span>` : ""}</td>
      <td><div class="row" style="gap:6px;flex-wrap:wrap">${m ? open ? `<button class="btn sm" data-ma="move" data-p="${p.id}" data-id="${m.id}">Change time</button><button class="btn sm ghost" data-ma="done" data-id="${m.id}">Done</button><button class="btn sm ghost" data-ma="cancel" data-id="${m.id}">Cancel</button>` : "" : past ? "" : `<button class="btn sm" data-ma="book" data-p="${p.id}">Choose time</button>`}</div></td></tr>`; }).join("");
  el.innerHTML = `<details class="card" style="margin-bottom:14px" ${set ? "" : "open"}><summary><b>Your days and hours for meets</b> <span class="small muted">${set ? `${c.windows.map((w) => `${WD[w.dow]} ${w.from}–${w.to}`).join(", ")} · ${c.minutes} min each` : "not chosen yet"}</span></summary>
      <form id="mw" style="margin-top:12px"><p class="small muted" style="margin:0 0 8px">Choose when you're free to meet interns, within office hours. Meets are placed only in these times and never on top of your other meetings.</p>
        <div id="mw-l">${(set ? c.windows : [{}]).map(winRow).join("")}</div><button type="button" class="btn sm" id="mw-add">${ico("plus")} Add a day</button>
        <div class="fields" style="margin-top:12px"><div class="field"><label for="mw-m">Length of each meet</label><select id="mw-m">${[30, 45, 60].map((n) => `<option value="${n}" ${n === c.minutes ? "selected" : ""}>${n} minutes</option>`).join("")}</select></div>
          <div class="field"><label for="mw-p">Place or video link</label><input id="mw-p" maxlength="300" value="${esc(c.place)}" placeholder="Khamla office"></div></div>
        <label class="check"><input type="checkbox" id="mw-a" ${c.auto || !set ? "checked" : ""}> Schedule next week by itself every Thursday</label>
        <p class="err" id="mw-err" role="alert"></p><button class="btn primary">Save</button></form></details>
    <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px"><div class="row" style="gap:6px"><button class="btn sm" data-mwk="-7" aria-label="Week before">‹</button><b>${r.week === now ? "This week" : r.week === addDays(now, 7) ? "Next week" : "Week"} · ${fmtShort(r.week)} to ${fmtShort(addDays(r.week, 5))}</b><button class="btn sm" data-mwk="7" aria-label="Week after">›</button></div>
      ${set && none.length && !past ? `<button class="btn primary" id="mw-plan">Schedule ${none.length === r.people.length ? "everyone" : `the ${none.length} left`}</button>` : ""}</div>
    ${set && fits < r.people.length ? `<p class="small" style="margin:0 0 10px;color:#9a5b06">Your hours fit ${fits} meets a week and you have ${r.people.length} interns. Add more time so that everyone gets one.</p>` : ""}
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Intern</th><th>Meet</th><th>Status</th><th></th></tr></thead><tbody>${r.people.map(row).join("") || `<tr><td colspan="4" class="muted">No interns yet.</td></tr>`}</tbody></table></div></div>`;
  const wire = () => $$(".mw-x", el).forEach((b) => (b.onclick = () => b.closest(".mw").remove())); wire();
  $("#mw-add").onclick = () => { $("#mw-l").insertAdjacentHTML("beforeend", winRow()); wire(); };
  $("#mw").onsubmit = async (e) => { e.preventDefault(); const b = e.submitter; if (b) b.disabled = true;
    try { await rpc("in_meet_settings_save", { p: { minutes: +$("#mw-m").value, place: $("#mw-p").value, auto: $("#mw-a").checked, windows: $$(".mw", el).map((x) => ({ dow: +$(".mw-d", x).value, from: $(".mw-f", x).value, to: $(".mw-t", x).value })) } }); toast("Hours saved"); vMeets(); }
    catch (x) { $("#mw-err").textContent = x.message; if (b) b.disabled = false; } };
  $$("[data-mwk]", el).forEach((b) => (b.onclick = () => { S.meetWeek = addDays(S.meetWeek, +b.dataset.mwk); vMeets(); }));
  $("#mw-plan") && ($("#mw-plan").onclick = async (e) => { e.target.disabled = true; try { const x = await rpc("in_meet_plan", { p_week: S.meetWeek }); toast(x.left.length ? `${x.booked} scheduled. No free time left for ${x.left.join(", ")}.` : `${x.booked} meets scheduled`, x.left.length ? "error" : undefined); vMeets(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  $$("[data-ma]", el).forEach((b) => (b.onclick = async () => { const a = b.dataset.ma, p = r.people.find((x) => x.id === b.dataset.p), m = p?.meets.find((x) => x.id === b.dataset.id);
    if (a === "move" || a === "book") return meetForm(p, m, vMeets);
    if (a === "cancel" && !(await confirmBox("Cancel this meet?", "It disappears from the intern's portal too.", "Cancel meet", { danger: true }))) return;
    try { await q(sb.from("in_meetings").update({ status: a === "done" ? "done" : "cancelled" }).eq("id", b.dataset.id)); vMeets(); } catch (x) { toast(x.message, "error"); } }));
}

/* ---------------------------------------------------------------- Intern: notifications & reminders */
async function buildAlerts() {
  const me = myId(); if (!me) return [];
  const d = todayIST(), wk = addDays(d, -7);
  const [tasks, reps, clients] = await Promise.all([q(sb.from("in_tasks").select("*").eq("person_id", me).order("created_at", { ascending: false }).limit(300)),
    q(sb.from("in_reports").select("day,status,comment").eq("person_id", me).gte("day", wk)), q(sb.from("in_clients").select("*").eq("person_id", me))]);
  const out = (S.pts?.offers || []).map((o) => ["info", "⭐", `Extra task you can take: “${o.title}” (${o.worth} points)`, "points"]);
  const meets = S.meetsOk ? (await rpc("in_meet_mine").catch(() => ({ meets: [] }))).meets : [];
  meets.filter((m) => m.status === "scheduled" && new Date(m.starts_at) > new Date()).forEach((m) => { const md = dayIST(m.starts_at); out.push([md <= addDays(d, 1) ? "warn" : "info", "🤝", `Weekly meet with Kunal sir: ${md === d ? "today" : md === addDays(d, 1) ? "tomorrow" : meetDay(md)}, ${tIST(m.starts_at)} (${m.minutes} min)`, "meets"]); });
  tasks.filter((t) => t.status !== "done" && t.due_date && t.due_date < d).forEach((t) => out.push(["bad", "⏰", `Overdue: “${t.title}” was due ${fmtShort(t.due_date)}`, "tasks"]));
  tasks.filter((t) => t.status !== "done" && t.due_date === d).forEach((t) => out.push(["warn", "📌", `Due today: “${t.title}”`, "tasks"]));
  tasks.filter((t) => t.status !== "done" && t.due_date === addDays(d, 1)).forEach((t) => out.push(["warn", "🗓️", `Due tomorrow: “${t.title}”`, "tasks"]));
  tasks.filter((t) => t.feedback && t.status === "doing" && t.reviewed_at).forEach((t) => out.push(["bad", "↩️", `Sent back: “${t.title}”. ${t.feedback}`, "tasks"]));
  tasks.filter((t) => t.created_at.slice(0, 10) >= wk && t.status === "todo").forEach((t) => out.push(["info", "🆕", `New task: “${t.title}”${t.due_date ? ` (due ${fmtShort(t.due_date)})` : ""}`, "tasks"]));
  reps.filter((r) => r.status === "returned").forEach((r) => out.push(["bad", "📝", `Your report for ${fmtShort(r.day)} was sent back${r.comment ? ": " + r.comment : ""}`, "reports"]));
  if (!reps.some((r) => r.day === d) && new Date().toLocaleTimeString("en-GB", { timeZone: IST }) > "17:00") out.push(["warn", "📝", "Send today's daily report before you leave", "today"]);
  clients.filter((c) => AUTO_SRC.includes(c.source) && isNew(c)).forEach((c) => out.push(["bad", "🔔", `New lead: ${c.name}${c.business && c.business !== c.name ? ` (${c.business})` : ""}. Call within 15 minutes`, "clients"]));
  const due = clients.filter((c) => dueNow(c) && !(AUTO_SRC.includes(c.source) && isNew(c))).sort((a, b) => again(b) - again(a) || demoOver(b) - demoOver(a) || (dueOf(a) < dueOf(b) ? -1 : 1));
  due.slice(0, 5).forEach((c) => out.push(["warn", "📞", `${demoOver(c) ? `Demo ended for ${c.name}. Follow up today` : `Follow up with ${c.name}`}${again(c) ? ": they contacted us again" : ""}`, "clients"]));
  if (due.length > 5) out.push(["warn", "📞", `${due.length - 5} more clients to follow up today`, "clients"]);
  return out;
}
async function alertBadge() {
  if (isMgr() || !myId()) return; const n = (await buildAlerts()).filter((a) => a[0] !== "info").length, a = document.querySelector('.in-tabs a[href="#alerts"]'); if (!a) return;
  a.querySelector(".in-badge")?.remove(); if (n) a.insertAdjacentHTML("beforeend", `<b class="in-badge">${n > 99 ? "99+" : n}</b>`);
}
async function vAlerts() {
  const el = view(), list = await buildAlerts();
  el.innerHTML = `<p class="small muted" style="margin:0 0 10px">Reminders also come on WhatsApp: when a task is assigned and a day before each deadline.</p>
    ${list.length ? `<div class="in-alerts">${list.map(([k, i, t, to]) => `<button class="card in-alert ${k}" data-to="${to}"><span class="in-ai">${i}</span><span class="grow">${esc(t)}</span><span class="muted">›</span></button>`).join("")}</div>` : empty("You're all caught up. 🎉")}`;
  $$("[data-to]", el).forEach((b) => (b.onclick = () => go(b.dataset.to)));
}

/* ---------------------------------------------------------------- Feedback */
const FBK = { praise: ["👏 Well done", "good"], improve: ["🛠 To improve", "warn"], note: ["📌 Note", "info"] };
const fbWhen = (t) => new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
/* ---------------------------------------------------------------- New leads: website leads without an owner.
   Interns on the sales challenge pick a lead (first come, first served); it becomes their client and counts in the challenge. */
async function vLeads() {
  const el = view(), r = await rpc("in_leads");
  if (!r.allowed) { el.innerHTML = `<div class="card"><p>New leads are open to the sales challenge team.</p></div>`; return; }
  const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short" }); };
  const open = r.leads.filter((l) => l.status === "new"), mine = r.leads.filter((l) => l.status !== "new" && (r.mgr || l.taken_by === myId()));
  const card = (l) => `<article class="card" style="padding:12px 14px;margin-bottom:8px">
    <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${esc(l.name)}${l.business ? " · " + esc(l.business) : ""}</b><span class="small muted">${ago(l.created_at)}</span></div>
    <p class="small" style="margin:4px 0">${l.source && l.source !== "website" ? `<span class="tag">${esc(SRC[l.source] || l.source)}</span> ` : ""}${l.need ? `<span class="pill info">${esc(l.need)}</span> ` : ""}${l.city ? esc(l.city) + " · " : ""}<span class="num">${esc(l.phone)}</span></p>
    ${l.message ? `<p class="small muted" style="white-space:pre-wrap;margin:4px 0">${esc(l.message)}</p>` : ""}
    ${l.status === "new" ? `<button class="btn primary sm" data-take="${l.id}">Take this lead</button>`
      : `<p class="small" style="margin:6px 0 0">${l.taken_name ? `Taken by <b>${esc(l.taken_name)}</b> · ` : ""}${l.taken_at ? ago(l.taken_at) : ""}
         ${l.taken_by === myId() ? ` · <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/${l.phone.replace(/\D/g, "")}?text=${encodeURIComponent(`Hi ${l.name}, this is ${S.me.person?.name || "the Branditude team"} from Branditude. You asked about ${l.need || "our software"} on our website. When is a good time for a quick 10-minute demo?`)}">WhatsApp</a> <a class="btn sm" href="tel:${esc(l.phone)}">Call</a>` : ""}</p>`}
  </article>`;
  el.innerHTML = `<div class="card" style="margin-bottom:12px"><h2 style="margin:0 0 4px">New leads</h2><p class="small muted" style="margin:0">People who contacted us and have no intern yet. Take one and it becomes your client, so it counts in your sales challenge. First come, first served: call or WhatsApp within 15 minutes.</p></div>
    <h3>Open leads (${open.length})</h3>${open.length ? open.map(card).join("") : `<p class="muted">No open leads right now. When leads are shared in turns, yours are already in the CRM.</p>`}
    <h3 style="margin-top:18px">${r.mgr ? "Taken leads" : "My leads"} (${mine.length})</h3>${mine.map(card).join("") || `<p class="muted">None yet.</p>`}`;
  $$("[data-take]", el).forEach((b) => (b.onclick = async () => { b.disabled = true;
    try { await rpc("in_lead_take", { p_lead: b.dataset.take }); toast("Lead is yours. It's in your CRM too."); vLeads(); } catch (x) { toast(x.message, "error"); vLeads(); } }));
}
async function vFeedback() {
  const el = view(), mgr = isMgr(), me = myId();
  const rows = (await q(sb.from("in_feedback").select("*").order("created_at", { ascending: false }).limit(300))).filter((f) => !isPick(f));   // role choices show in Interns > Roles & day off
  const card = (f, opts = {}) => `<article class="card in-fb ${!f.seen_at && opts.mine ? "unseen" : ""}" style="padding:12px 14px;margin-bottom:8px${!f.seen_at && opts.mine ? ";border-left:4px solid var(--brand)" : ""}">
    <div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><span>${f.to_person ? `<span class="pill ${FBK[f.kind][1]}">${FBK[f.kind][0]}</span> ` : ""}<span class="small muted">${opts.who ? esc(opts.who) + " · " : ""}${fbWhen(f.created_at)}</span></span>
      <span class="row" style="gap:6px">${opts.seen ? `<span class="small muted">${opts.seen}</span>` : ""}${!f.seen_at && opts.mine ? `<button class="btn sm" data-fbs="${f.id}">✓ Seen</button>` : ""}${mgr && opts.del ? `<button class="btn sm ghost" data-fbd="${opts.del}" aria-label="Delete">🗑</button>` : ""}</span></div>
    <p style="white-space:pre-wrap;margin:6px 0 0">${esc(f.body)}</p></article>`;
  if (mgr) {
    const sent = rows.filter((f) => f.to_person), fromInterns = rows.filter((f) => !f.to_person);
    const batches = []; const by = {}; for (const f of sent) { const k = f.batch || f.id; if (!by[k]) { by[k] = { f, to: [], seen: 0 }; batches.push(by[k]); } by[k].to.push(f.to_person); if (f.seen_at) by[k].seen++; }
    S.fbFilter = S.fbFilter || "";
    const list = batches.filter((b) => !S.fbFilter || b.to.includes(S.fbFilter));
    el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px"><select id="fb-f" style="width:auto" aria-label="Show feedback for"><option value="">All interns</option>${S.people.filter((p) => p.role !== "mentor").map((p) => `<option value="${p.id}" ${S.fbFilter === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
        <button class="btn primary" id="fb-new">＋ Post feedback</button></div>
      ${fromInterns.length ? `<h3 style="margin:4px 0 8px">From interns${fromInterns.some((f) => !f.seen_at) ? ` <span class="pill warn">${fromInterns.filter((f) => !f.seen_at).length} new</span>` : ""}</h3>${fromInterns.map((f) => card(f, { who: nameOf(f.from_person), mine: true, del: f.id })).join("")}<h3 style="margin:18px 0 8px">Posted by you</h3>` : ""}
      ${list.length ? list.map((b) => card(b.f, { who: "To " + (b.to.length > 3 ? `${b.to.length} interns` : b.to.map(nameOf).join(", ")), seen: `Seen ${b.seen}/${b.to.length}`, del: b.to.length === 1 ? b.f.id : "" })).join("") : '<p class="muted">No feedback posted yet. Post praise, things to improve or notes for one intern, a group or everyone.</p>'}`;
    $("#fb-f").onchange = (e) => { S.fbFilter = e.target.value; vFeedback(); };
    $("#fb-new").onclick = () => postFeedback();
  } else {
    const mine = rows.filter((f) => f.to_person === me), sent = rows.filter((f) => !f.to_person && f.from_person === me);
    el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap"><span class="small muted">Feedback from your admin. Tap ✓ Seen once you've read it.</span><button class="btn" id="fb-new">✉ Send feedback to admin</button></div>
      ${mine.length ? mine.map((f) => card(f, { mine: true })).join("") : '<p class="muted">No feedback yet.</p>'}
      ${sent.length ? `<h3 style="margin:18px 0 8px">You sent</h3>${sent.map((f) => card(f, { seen: f.seen_at ? "Seen by admin" : "Not seen yet" })).join("")}` : ""}`;
    $("#fb-new").onclick = () => formModal({ title: "Feedback to admin", submitLabel: "Send", fields: [{ key: "body", label: "Your feedback", type: "textarea", required: true, placeholder: "What's going well, what could be better, ideas…" }],
      onSave: async (v) => { await rpc("in_feedback_post", { p_people: [], p: { body: v.body } }); toast("Sent to admin"); vFeedback(); } });
  }
  $$("[data-fbs]", el).forEach((b) => (b.onclick = async () => { await rpc("in_feedback_seen", { p_id: b.dataset.fbs }); vFeedback(); }));
  $$("[data-fbd]", el).forEach((b) => (b.onclick = async () => { if (!(await confirmBox("Delete this feedback?"))) return; await rpc("in_feedback_delete", { p_id: b.dataset.fbd }); toast("Deleted"); vFeedback(); }));
}
function postFeedback(pre = {}) {
  const people = S.people.filter((p) => p.status !== "left" && p.role !== "mentor");
  const m = openModal(`<div class="modal-head"><h2>Post feedback</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="fbf"><div class="field"><label>To</label><div class="chips" id="fb-to"><button type="button" class="chip" data-all="1" aria-pressed="false">Everyone</button>${S.groups.map((g) => `<button type="button" class="chip" data-g="${g.id}" aria-pressed="false">${esc(grpLabel(g.id))}</button>`).join("")}</div>
      <div class="chips" id="fb-pp" style="margin-top:6px">${people.map((p) => `<button type="button" class="chip" data-p="${p.id}" aria-pressed="${pre.to === p.id}">${esc(p.name)}</button>`).join("")}</div></div>
      <div class="field"><label for="fb-k">Type</label><select id="fb-k"><option value="praise">👏 Well done</option><option value="improve">🛠 To improve</option><option value="note" selected>📌 Note</option></select></div>
      <div class="field"><label for="fb-b">Feedback</label><textarea id="fb-b" rows="4" maxlength="3000" required placeholder="Be specific: what they did, and what to do next time."></textarea></div>
      <p class="err" id="fb-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="fb-go">Post feedback</button></div></form>`);
  $$(".chip", m).forEach((c) => (c.onclick = () => { const on = c.getAttribute("aria-pressed") !== "true";
    if (on && c.dataset.g) $$("#fb-to [data-g]", m).forEach((x) => x.setAttribute("aria-pressed", "false"));   // one group at a time
    c.setAttribute("aria-pressed", on); }));
  m.querySelector("#fbf").onsubmit = async (e) => { e.preventDefault(); const err = (x) => (m.querySelector("#fb-err").textContent = x);
    const pp = $$("#fb-pp .chip[aria-pressed=true]", m).map((c) => c.dataset.p), grps = $$("#fb-to [data-g][aria-pressed=true]", m).map((c) => c.dataset.g), all = !!m.querySelector("#fb-to [data-all][aria-pressed=true]");
    if (!pp.length && !grps.length && !all) return err("Choose who it's for");
    const btn = m.querySelector("#fb-go"); btn.disabled = true;
    try { const n = await rpc("in_feedback_post", { p_people: pp, p: { kind: m.querySelector("#fb-k").value, body: m.querySelector("#fb-b").value, group_id: grps[0] || "", everyone: all } });
      closeModal(); toast(`Feedback posted to ${n} ${n === 1 ? "intern" : "interns"}`); if (S.tab === "feedback") vFeedback(); } catch (x) { err(x.message); btn.disabled = false; } };
}

/* ---------------------------------------------------------------- Growth Plan attendance module, white-label, inside the portal */
async function vGpAtt() {
  const el = view(), r = await rpc("in_rules");
  if (!r.linked) { el.innerHTML = `<div class="card empty">Link the Growth Plan attendance module first (Rules → Create "Branditude Global" and link it).</div>`; return; }
  const { mountAttendance } = await import("./embed-attendance.js");
  await mountAttendance(el, r.business_id, { title: "Interns attendance" });
}

/* ---------------------------------------------------------------- Passes and requests */
const fmtMonth = (m) => new Date(m + "-15").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const hm = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + (m || 0); };
const istMin = (iso) => { const s = new Date(iso).toLocaleTimeString("en-GB", { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false }); return hm(s); };
// day by day: late ≤ t1 uses a short pass, ≤ t2 a long pass; same for leaving early; approved days use none
function passCount(att, r) {
  const z = { l1: 0, l2: 0, e1: 0, e2: 0, over: [], ok: 0 }, end = hm(r.shift_end);
  for (const a of [...att].sort((x, y) => (x.day < y.day ? -1 : 1))) {
    if (!a.check_in) continue;
    const late = a.late_min || 0;
    if (late > 0) { if (a.late_ok) z.ok++; else if (late <= r.t1_min && z.l1 < r.t1_days) z.l1++; else if (late <= r.t2_min && z.l2 < r.t2_days) z.l2++; else z.over.push({ day: a.day, what: `late ${late} min` }); }
    if (a.check_out && r.early_passes) { const early = end - istMin(a.check_out);
      if (early > (r.grace || 0)) { if (a.early_ok) z.ok++; else if (early <= r.t1_min && z.e1 < r.t1_days) z.e1++; else if (early <= r.t2_min && z.e2 < r.t2_days) z.e2++; else z.over.push({ day: a.day, what: `left ${early} min early` }); } }
  }
  return z;
}
const bar = (used, of, label) => `<div style="margin:6px 0"><div class="row small" style="justify-content:space-between"><span>${label}</span><b>${of - used} of ${of} left</b></div><div style="height:8px;border-radius:6px;background:var(--line);overflow:hidden"><div style="height:100%;width:${of ? Math.min(100, used / of * 100) : 0}%;background:${used >= of ? "#d9534f" : "#2e9d5b"}"></div></div></div>`;
function passBars(z, r) {
  return bar(z.l1, r.t1_days, `Late up to ${r.t1_min} min`) + bar(z.l2, r.t2_days, `Late up to ${r.t2_min} min`) + (r.early_passes ? bar(z.e1, r.t1_days, `Leave early up to ${r.t1_min} min`) + bar(z.e2, r.t2_days, `Leave early up to ${r.t2_min} min`) : "")
    + (z.over.length ? `<p class="small" style="margin:8px 0 0;color:#b42318"><b>Needs approval:</b> ${z.over.map((o) => `${fmtShort(o.day)} (${o.what})`).join(", ")}. Send a late / early request for these days.</p>` : "")
    + (z.ok ? `<p class="small muted" style="margin:6px 0 0">${z.ok} day${z.ok > 1 ? "s" : ""} approved by the admin (no pass used).</p>` : "");
}
const RQK = { leave: "🌴 Leave", late: "⏰ Late arrival", early: "🏃 Leaving early" }, RQS = { pending: ["Waiting for approval", "warn"], approved: ["Approved", "good"], declined: ["Declined", "bad"], cancelled: ["Cancelled", ""] };
function reqCard(r, admin) {
  const st = RQS[r.status] || [r.status, ""];
  return `<div class="in-mt" style="margin-top:8px"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap"><div><b>${RQK[r.kind]}${admin ? ` · ${esc(nameOf(r.person_id))}` : ""}</b>
      <div class="small">${fmtShort(r.day_from)}${r.day_to !== r.day_from ? ` – ${fmtShort(r.day_to)}` : ""}${r.minutes ? ` · about ${r.minutes} min` : ""}${r.status === "approved" && r.kind === "leave" ? ` · ${r.paid ? "paid" : "unpaid"} leave` : ""}</div>
      <div class="small muted" style="white-space:pre-wrap">${esc(r.reason)}</div>${r.admin_note ? `<div class="small"><b>Admin:</b> ${esc(r.admin_note)}</div>` : ""}</div>
    <div class="row" style="gap:6px;align-items:center"><span class="pill ${st[1]}">${st[0]}</span>
      ${r.status === "pending" && !admin ? `<button class="btn sm ghost" data-rqx="${r.id}">Cancel</button>` : ""}
      ${r.status === "pending" && admin ? `<button class="btn sm primary" data-rqa="${r.id}">✓ Approve</button><button class="btn sm ghost" data-rqd="${r.id}">✗ Decline</button>` : ""}</div></div></div>`;
}
function requestForm(kind) {
  const leave = kind === "leave";
  formModal({ title: leave ? "Request leave" : "Ask to come late or leave early", submitLabel: "Send request",
    values: { kind: leave ? "leave" : "late", day_from: todayIST(), day_to: todayIST(), minutes: 30 },
    fields: [...(leave ? [] : [{ key: "kind", label: "What", type: "select", options: [["late", "Come late"], ["early", "Leave early"]] }]),
      { key: "day_from", label: leave ? "From" : "Date", type: "date", required: true }, ...(leave ? [{ key: "day_to", label: "To", type: "date", required: true }] : [{ key: "minutes", label: "About how many minutes", type: "number", min: 1, max: 600 }]),
      { key: "reason", label: "Reason", type: "textarea", required: true, full: true, placeholder: leave ? "e.g. college exam, family function" : "e.g. college lecture till 11:30" }],
    onSave: async (v) => { await rpc("in_request_create", { p: { ...v, kind: leave ? "leave" : v.kind } }); toast("Request sent. You'll see the answer here."); if (S.tab === "myatt") vMyAtt(); } });
}
async function vRequests(el) {
  const rows = await q(sb.from("in_requests").select("*").order("status").order("created_at", { ascending: false }).limit(200));
  const pend = rows.filter((r) => r.status === "pending"), done = rows.filter((r) => r.status !== "pending");
  el.innerHTML = `<div class="card"><h3 style="margin:0 0 4px">Waiting for you${pend.length ? ` <span class="pill warn">${pend.length}</span>` : ""}</h3>
      <p class="small muted" style="margin:0">Approved leave is marked in the Growth Plan attendance as paid or unpaid leave. Approved late / early days don't use a pass and aren't counted.</p>
      ${pend.length ? pend.map((r) => reqCard(r, true)).join("") : '<p class="small muted" style="margin-top:8px">Nothing waiting.</p>'}</div>
    ${done.length ? `<div class="card" style="margin-top:12px"><h3 style="margin:0">Earlier requests</h3>${done.map((r) => reqCard(r, true)).join("")}</div>` : ""}`;
  $$("[data-rqa]", el).forEach((b) => (b.onclick = () => { const r = rows.find((x) => x.id === b.dataset.rqa);
    formModal({ title: `Approve · ${nameOf(r.person_id)}`, submitLabel: "✓ Approve", values: { paid: true },
      fields: [...(r.kind === "leave" ? [{ key: "paid", label: "Paid leave (untick for unpaid)", type: "checkbox" }] : []), { key: "note", label: "Note to the intern (optional)", full: true }],
      onSave: async (v) => { await rpc("in_request_decide", { p_id: r.id, p_ok: true, p_note: v.note || "", p_paid: r.kind === "leave" ? !!v.paid : true }); toast("Approved"); reqBadge(); vRequests(el); } }); }));
  $$("[data-rqd]", el).forEach((b) => (b.onclick = () => formModal({ title: "Decline request", submitLabel: "Decline", fields: [{ key: "note", label: "Reason (shown to the intern)", required: true, full: true }],
    onSave: async (v) => { await rpc("in_request_decide", { p_id: b.dataset.rqd, p_ok: false, p_note: v.note }); toast("Declined"); reqBadge(); vRequests(el); } })));
}
async function reqBadge() {
  if (!isMgr()) return; try { const { count } = await sb.from("in_requests").select("id", { count: "exact", head: true }).eq("status", "pending"); S.reqN = count || 0;
    const a = document.querySelector('.in-tabs a[href="#interns"]'); if (!a) return; a.querySelector(".in-badge")?.remove(); if (S.reqN) a.insertAdjacentHTML("beforeend", `<b class="in-badge">${S.reqN}</b>`); } catch {}
}

/* ---------------------------------------------------------------- Intern: my attendance */
async function vMyAtt() {
  const el = view(), p = S.me.person, [y, mo] = S.month.split("-").map(Number), nd = new Date(y, mo, 0).getDate();
  const [att, rules] = await Promise.all([q(sb.from("in_attendance").select("*").eq("person_id", p.id).gte("day", `${S.month}-01`).lte("day", `${S.month}-${String(nd).padStart(2, "0")}`).order("day")), rpc("in_rules")]);
  const by = Object.fromEntries(att.map((a) => [a.day, a])), d = todayIST(), first = new Date(y, mo - 1, 1).getDay();
  const present = att.filter((a) => a.check_in).length, late = att.filter((a) => a.late).length, h = att.reduce((s, a) => s + hrs(a), 0);
  let absent = 0; for (let i = 1; i <= nd; i++) { const day = `${S.month}-${String(i).padStart(2, "0")}`; if (day < d && day >= (p.start_date || "") && rules.workdays.includes(new Date(day + "T12:00").getDay()) && !by[day]?.check_in) absent++; }
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="ma-m" value="${S.month}" style="width:auto" aria-label="Month"><button class="btn sm" id="ma-col">${ico("receipt")} College report</button></div>
    <div class="in-today" style="margin-bottom:12px"><div><b>${present}</b><span>days present</span></div><div><b>${present - late}</b><span>on time</span></div><div><b>${late}</b><span>late</span></div><div><b>${absent}</b><span>absent</span></div><div><b>${h.toFixed(1)}</b><span>hours</span></div></div>
    <div class="card"><div class="in-cal">${WD.map((w) => `<span class="h">${w}</span>`).join("")}${"<span></span>".repeat(first)}${Array.from({ length: nd }, (_, i) => { const day = `${S.month}-${String(i + 1).padStart(2, "0")}`, a = by[day], wd = rules.workdays.includes(new Date(day + "T12:00").getDay());
      const cls = a?.leave ? "lv" : a?.check_in ? (a.late && !a.late_ok ? "late" : "ok") : day < d && wd && day >= (p.start_date || "") ? "abs" : !wd ? "off" : "";
      return `<span class="d ${cls} ${day === d ? "today" : ""}" title="${a?.check_in ? `${tIST(a.check_in)} – ${tIST(a.check_out)}${a.late ? ` · late ${a.late_min} min` : ""}` : ""}"><b>${i + 1}</b>${a?.leave ? `<small>Leave</small>` : a?.check_in ? `<small>${tIST(a.check_in)}</small>` : ""}</span>`; }).join("")}</div>
      <p class="small muted" style="margin:10px 0 0">Green = on time · Orange = late · Red = absent · Grey = off day. On time means checked in within ${rules.grace} minutes of ${rules.shift_start}.</p></div>`;
  const pz = passCount(att, rules), reqs = await q(sb.from("in_requests").select("*").eq("person_id", p.id).order("created_at", { ascending: false }).limit(30));
  el.insertAdjacentHTML("beforeend", `<div class="in-dash" style="margin-top:12px"><div class="card"><h3 style="margin:0 0 4px">Late & early passes · ${fmtMonth(S.month)}</h3>
      ${rules.passes ? `<p class="small muted" style="margin:0 0 10px">Office ${rules.shift_start}–${rules.shift_end}. Each month you can come up to ${rules.t1_min} min late on ${rules.t1_days} days and up to ${rules.t2_min} min late on ${rules.t2_days} more days${rules.early_passes ? ", and the same for leaving early" : ""}. Anything more needs approval: send a request below.</p>
      ${passBars(pz, rules)}` : `<p class="small muted">Passes are not switched on.</p>`}</div>
    <div class="card"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><h3 style="margin:0">My requests</h3><span class="row" style="gap:6px"><button class="btn sm primary" data-rq="leave">＋ Request leave</button><button class="btn sm" data-rq="late">Late / early approval</button></span></div>
      ${reqs.length ? reqs.map((r) => reqCard(r, false)).join("") : '<p class="small muted" style="margin-top:8px">No requests yet. Ask for leave or for approval to come late or leave early here; the admin approves it in the portal.</p>'}</div></div>`);
  $$("[data-rq]", el).forEach((b) => (b.onclick = () => requestForm(b.dataset.rq)));
  $$("[data-rqx]", el).forEach((b) => (b.onclick = async () => { await rpc("in_request_cancel", { p_id: b.dataset.rqx }); toast("Request cancelled"); vMyAtt(); }));
  $("#ma-m").onchange = (e) => { S.month = e.target.value; vMyAtt(); };
  $("#ma-col").onclick = () => { S.tab = "college"; draw(); };
}

/* ---------------------------------------------------------------- Daily reports */
async function vReports() {
  const el = $("#in-view"), mgr = isMgr(), st = S.repStatus ?? (mgr ? "pending" : "");
  let qy = sb.from("in_reports").select("*").order("day", { ascending: false }).order("created_at", { ascending: false }).limit(300);
  if (!mgr) qy = qy.eq("person_id", myId());
  if (mgr && S.repDay) qy = qy.eq("day", S.repDay);
  if (st) qy = qy.eq("status", st);
  const list = await q(qy);
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap;align-items:center">
      ${mgr ? `<div class="seg" role="group" aria-label="Which reports">${[["pending", "To approve"], ["returned", "Sent back"], ["approved", "Approved"], ["", "All"]].map(([k, l]) => `<button type="button" data-rs="${k}" aria-pressed="${st === k}">${l}</button>`).join("")}</div>
        <input id="rp-day" type="date" value="${S.repDay || ""}" style="width:auto" aria-label="Day">${S.repDay ? `<button class="btn sm ghost" id="rp-all">All days</button>` : ""}
        ${st === "pending" && list.length > 1 ? `<button class="btn sm primary" id="rp-okall" style="margin-left:auto">Approve all ${list.length}</button>` : ""}` : `<span class="muted small">Each report is approved by your mentor. Only approved reports go into your college report.</span>`}</div>
    ${list.length ? `<div class="list">${list.map((r) => `<div class="card in-rep st-${r.status}" style="margin-bottom:10px"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${mgr ? esc(nameOf(r.person_id)) + " · " : ""}${fmtDate(r.day)}</b>
        <span class="row" style="gap:6px"><span class="small muted">${r.hours != null ? `${+r.hours} h` : ""}</span><span class="pill ${RSTAT[r.status][1]}">${RSTAT[r.status][0]}</span></span></div>
      <p style="white-space:pre-wrap;margin:6px 0">${esc(r.done)}</p>${r.next ? `<p class="small" style="margin:4px 0"><b>Next:</b> ${esc(r.next)}</p>` : ""}${r.blockers ? `<p class="small" style="margin:4px 0;color:var(--bad)"><b>Stuck:</b> ${esc(r.blockers)}</p>` : ""}
      ${mgr ? `<div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap"><input data-cm="${r.id}" value="${esc(r.comment || "")}" placeholder="Comment for ${esc(nameOf(r.person_id).split(" ")[0])} (needed to send back)" style="flex:1;min-width:200px">
          ${r.status !== "approved" ? `<button class="btn sm primary" data-rv="ok" data-id="${r.id}">Approve</button>` : ""}${r.status !== "returned" ? `<button class="btn sm" data-rv="back" data-id="${r.id}">Send back</button>` : ""}</div>`
        : r.comment ? `<p class="small" style="margin:6px 0 0;${r.status === "returned" ? "color:var(--bad)" : ""}"><b>Mentor:</b> ${esc(r.comment)}</p>` : ""}</div>`).join("")}</div>`
      : `<div class="card empty">${mgr ? (st === "pending" ? "All reports are approved. 🎉" : "No reports here.") : "No reports yet. Send today's report from the Today tab."}</div>`}`;
  if (!mgr) return;
  $$("[data-rs]", el).forEach((b) => (b.onclick = () => { S.repStatus = b.dataset.rs; vReports(); }));
  $("#rp-day").onchange = (e) => { S.repDay = e.target.value; vReports(); };
  $("#rp-all") && ($("#rp-all").onclick = () => { S.repDay = ""; vReports(); });
  $("#rp-okall") && ($("#rp-okall").onclick = async (e) => { if (!(await confirmBox(`Approve ${list.length} reports?`, "They'll count on the leaderboard and go into the college report.", "Approve all"))) return;
    e.target.disabled = true; try { const n = await rpc("in_report_review", { p_ids: list.map((r) => r.id), p_ok: true, p_comment: null }); toast(`${n} reports approved`); vReports(); repBadge(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  $$("[data-rv]", el).forEach((b) => (b.onclick = async () => { const id = b.dataset.id, cm = el.querySelector(`[data-cm="${id}"]`).value.trim(), ok = b.dataset.rv === "ok";
    if (!ok && !cm) { el.querySelector(`[data-cm="${id}"]`).focus(); return toast("Write what to change, then Send back", "error"); }
    b.disabled = true; try { await rpc("in_report_review", { p_ids: [id], p_ok: ok, p_comment: cm || null }); toast(ok ? "Approved" : "Sent back"); vReports(); repBadge(); } catch (x) { toast(x.message, "error"); b.disabled = false; } }));
}
// count of reports waiting for approval on the tab
async function repBadge() {
  if (!isMgr()) return; const a = document.querySelector('.in-tabs a[href="#reports"]'); if (!a) return;
  const { count } = await sb.from("in_reports").select("id", { count: "exact", head: true }).eq("status", "pending");
  a.querySelector(".in-badge")?.remove(); if (count) a.insertAdjacentHTML("beforeend", `<b class="in-badge">${count > 99 ? "99+" : count}</b>`);
}



/* ---------------------------------------------------------------- Mail (name@team.branditudeglobal.com) */
const MAILDOM = "team.branditudeglobal.com";
const fnCall = async (body) => { const { data, error } = await sb.functions.invoke("in-mail", { body }); if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); } return data; };
async function mailBadge() {
  if (!myId()) return; const n = await rpc("in_mail_unread"); const a = document.querySelector('.in-tabs a[href="#mail"]'); if (!a) return;
  a.querySelector(".in-badge")?.remove(); if (n) a.insertAdjacentHTML("beforeend", `<b class="in-badge">${n > 99 ? "99+" : n}</b>`);
}
const addrs = (list) => (list || []).map((x) => x.Name ? `${x.Name} <${x.Address}>` : x.Address || x).join(", ");
// ---------------- Mail, Gmail-style: Inbox, Starred, Sent, Drafts, All mail, Trash; search, select, star, archive, trash, unread
const MBOX = [["inbox", "Inbox", "inbox"], ["starred", "Starred", "star"], ["sent", "Sent", "send"], ["drafts", "Drafts", "book"], ["all", "All mail", "grid"], ["trash", "Trash", "out"]];
const mDate = (t) => { const d = new Date(t), today = new Date(); return d.toDateString() === today.toDateString() ? tIST(t) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: IST }); };
async function vMail() {
  const el = $("#in-view"), own = S.me.person, mgr = isMgr();
  if (mgr && !S.mailPeople) S.mailPeople = await q(sb.from("in_people").select("id,name,mail_name,status").not("mail_name", "is", null).order("name"));
  if (mgr && !S.mailWho) S.mailWho = own?.mail_name ? own.id : S.mailPeople[0]?.id || "";
  const p = mgr ? (S.mailWho === own?.id ? own : S.mailPeople.find((x) => x.id === S.mailWho)) : own, other = mgr && p && p.id !== own?.id;
  const picker = mgr && S.mailPeople.length ? `<select id="ml-who" aria-label="Mailbox" style="width:auto;max-width:100%">${own?.mail_name ? `<option value="${own.id}" ${S.mailWho === own.id ? "selected" : ""}>My mailbox</option>` : ""}${S.mailPeople.filter((x) => x.id !== own?.id).map((x) => `<option value="${x.id}" ${S.mailWho === x.id ? "selected" : ""}>${esc(x.name)} · ${esc(x.mail_name)}@${MAILDOM}${x.status === "left" ? " (left)" : ""}</option>`).join("")}</select>` : "";
  if (!p?.mail_name) { el.innerHTML = (picker ? `<div style="margin-bottom:10px">${picker}</div>` : "") + `<div class="card empty">${own ? "You don't have a portal email address yet. Ask your mentor." : "Team logins don't have a portal mailbox. Add yourself in Team as a mentor to get one."}</div>`; $("#ml-who") && ($("#ml-who").onchange = (e) => { S.mailWho = e.target.value; S.mailOpen = null; vMail(); }); return; }
  const box = S.mailBox || "inbox", qs = (S.mailQ || "").trim().toLowerCase();
  const cols = "id,folder,from_addr,from_name,to_addrs,subject,text_body,read,starred,archived,trashed_at,created_at,attachments";
  let qq = sb.from("in_mail").select(cols).eq("person_id", p.id).order("created_at", { ascending: false }).limit(300);
  if (box === "inbox") qq = qq.eq("folder", "inbox").eq("archived", false).is("trashed_at", null);
  else if (box === "sent") qq = qq.eq("folder", "sent").is("trashed_at", null);
  else if (box === "starred") qq = qq.eq("starred", true).is("trashed_at", null);
  else if (box === "all") qq = qq.is("trashed_at", null);
  else if (box === "trash") qq = qq.not("trashed_at", "is", null);
  const [rows, drafts, st, counts] = await Promise.all([box === "drafts" ? Promise.resolve([]) : q(qq),
    q(sb.from("in_mail_drafts").select("*").eq("person_id", p.id).order("updated_at", { ascending: false }).limit(100)),
    S.mailStatus ? Promise.resolve(S.mailStatus) : fnCall({ action: "status" }).catch(() => ({ ready: false })),
    q(sb.from("in_mail").select("id").eq("person_id", p.id).eq("folder", "inbox").eq("read", false).eq("archived", false).is("trashed_at", null))]);
  S.mailStatus = st;
  const match = (m) => !qs || [m.subject, m.from_name, m.from_addr, m.text_body, addrs(m.to_addrs)].join(" ").toLowerCase().includes(qs);
  const list = box === "drafts" ? drafts.filter((d) => !qs || [d.subject, d.to_addrs, d.text_body].join(" ").toLowerCase().includes(qs)) : rows.filter(match);
  S.mailSel = S.mailSel || new Set(); [...S.mailSel].forEach((id) => { if (!list.find((m) => m.id === id)) S.mailSel.delete(id); });
  const nUnread = counts.length, ro = other;
  el.innerHTML = `<div class="gm">
    <aside class="gm-side">${ro ? "" : `<button class="btn primary gm-compose" id="ml-new" ${st.ready ? "" : "disabled"}>${ico("plus")} Compose</button>`}
      <nav aria-label="Mail folders">${MBOX.map(([k, l, ic]) => `<button type="button" class="gm-f ${box === k ? "on" : ""}" data-mb="${k}">${ico(ic)}<span>${l}</span>${k === "inbox" && nUnread ? `<b>${nUnread}</b>` : k === "drafts" && drafts.length ? `<b class="m">${drafts.length}</b>` : ""}</button>`).join("")}</nav>
      <div class="small muted gm-addr">${ro ? `Viewing ${esc(p.name)}'s mailbox (view only)` : "Your address"}<br><b>${esc(p.mail_name)}@${MAILDOM}</b></div>
      ${picker ? `<div style="margin-top:10px">${picker}</div>` : ""}</aside>
    <section class="gm-main">
      ${st.ready ? "" : `<div class="card" style="margin-bottom:10px;border-color:#f1c27d;background:#fff8ec"><b>Email is being switched on.</b> <span class="small">You can't send or receive yet.</span></div>`}
      ${!mgr ? `<p class="small muted" style="margin:0 0 8px">This is a Branditude work mailbox. Your admin can also read it.</p>` : ""}
      <div class="gm-bar"><input type="search" id="ml-q" placeholder="Search mail" value="${esc(S.mailQ || "")}" aria-label="Search mail">
        ${box !== "drafts" ? `<label class="gm-all" title="Select all"><input type="checkbox" id="ml-all" ${list.length && S.mailSel.size === list.length ? "checked" : ""} aria-label="Select all"></label>` : ""}
        ${S.mailSel.size && !ro ? `<span class="gm-acts">${box === "trash" ? `<button class="btn sm" data-ba="restore">Restore</button><button class="btn sm" data-ba="forever">Delete forever</button>` : `<button class="btn sm" data-ba="archive" title="Archive">Archive</button><button class="btn sm" data-ba="trash">Delete</button><button class="btn sm" data-ba="read">Mark read</button><button class="btn sm" data-ba="unread">Mark unread</button>`}<span class="small muted">${S.mailSel.size} selected</span></span>` : ""}
        <button class="btn sm ghost" id="ml-ref" style="margin-left:auto">Refresh</button></div>
      <div class="card in-mlist">${list.length ? (box === "drafts" ? list.map((d) => `<button class="in-mrow gm-row" data-draft="${d.id}"><span></span><span></span><span class="in-mfrom" style="color:#b42318">Draft</span><span class="in-msub"><b>${esc(d.subject || "(no subject)")}</b> <span class="muted">— To: ${esc(d.to_addrs || "…")} · ${esc((d.text_body || "").replace(/\s+/g, " ").slice(0, 70))}</span></span><span class="in-mdate">${mDate(d.updated_at)}</span></button>`).join("")
        : list.map((m) => `<div class="in-mrow gm-row ${m.read || m.folder === "sent" ? "" : "unread"} ${S.mailSel.has(m.id) ? "sel" : ""}" data-mail="${m.id}" role="button" tabindex="0">
          <label class="gm-ck" onclick="event.stopPropagation()"><input type="checkbox" data-sel="${m.id}" ${S.mailSel.has(m.id) ? "checked" : ""} aria-label="Select"></label>
          <button class="gm-star ${m.starred ? "on" : ""}" data-star="${m.id}" ${ro ? "disabled" : ""} aria-label="${m.starred ? "Unstar" : "Star"}">${m.starred ? "★" : "☆"}</button>
          <span class="in-mfrom">${esc(m.folder === "sent" ? "To: " + addrs(m.to_addrs) : m.from_name || m.from_addr)}</span>
          <span class="in-msub"><b>${esc(m.subject || "(no subject)")}</b> <span class="muted">— ${esc((m.text_body || "").replace(/\s+/g, " ").slice(0, 90))}</span></span>
          <span class="in-mdate">${(m.attachments || []).length ? "📎 " : ""}${box === "all" && m.archived ? '<span class="pill">Archived</span> ' : ""}${mDate(m.created_at)}</span></div>`).join(""))
        : `<div class="empty" style="padding:30px;text-align:center">${qs ? "No mail matches your search." : box === "inbox" ? `No emails yet. Share ${esc(p.mail_name)}@${MAILDOM} with clients and colleges.` : box === "drafts" ? "No drafts. Anything you start writing is saved here." : box === "trash" ? "Trash is empty." : box === "starred" ? "Star important emails to find them here." : "Nothing here."}</div>`}</div>
      ${box === "trash" && list.length ? `<p class="small muted">Emails in Trash stay until you delete them forever.</p>` : ""}</section></div>`;
  const re = () => vMail();
  $$("[data-mb]", el).forEach((b) => (b.onclick = () => { S.mailBox = b.dataset.mb; S.mailSel = new Set(); re(); }));
  $("#ml-who") && ($("#ml-who").onchange = (e) => { S.mailWho = e.target.value; S.mailSel = new Set(); re(); });
  let tq; $("#ml-q").oninput = (e) => { clearTimeout(tq); tq = setTimeout(() => { S.mailQ = e.target.value; re().then(() => { const i = $("#ml-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); };
  $("#ml-ref").onclick = () => { S.mailStatus = null; re(); mailBadge(); };
  $("#ml-new") && ($("#ml-new").onclick = () => compose());
  $("#ml-all") && ($("#ml-all").onchange = (e) => { S.mailSel = new Set(e.target.checked ? list.map((m) => m.id) : []); re(); });
  $$("[data-sel]", el).forEach((c) => (c.onchange = () => { c.checked ? S.mailSel.add(c.dataset.sel) : S.mailSel.delete(c.dataset.sel); re(); }));
  $$("[data-star]", el).forEach((b) => (b.onclick = async (e) => { e.stopPropagation(); const m = list.find((x) => x.id === b.dataset.star); await q(sb.from("in_mail").update({ starred: !m.starred }).eq("id", m.id)); re(); }));
  $$("[data-ba]", el).forEach((b) => (b.onclick = async () => { const ids = [...S.mailSel], a = b.dataset.ba;
    if (a === "forever" && !(await confirmBox(`Delete ${ids.length} email${ids.length > 1 ? "s" : ""} forever?`, "This can't be undone.", "Delete forever", { danger: true }))) return;
    const up = { archive: { archived: true }, trash: { trashed_at: new Date().toISOString() }, read: { read: true }, unread: { read: false }, restore: { trashed_at: null } }[a];
    if (a === "forever") await q(sb.from("in_mail").delete().in("id", ids)); else await q(sb.from("in_mail").update(up).in("id", ids));
    toast({ archive: "Archived", trash: "Moved to Trash", read: "Marked as read", unread: "Marked as unread", restore: "Restored", forever: "Deleted forever" }[a]); S.mailSel = new Set(); mailBadge(); re(); }));
  $$("[data-mail]", el).forEach((r) => { const go = () => openMail(r.dataset.mail, ro); r.onclick = go; r.onkeydown = (e) => { if (e.key === "Enter") go(); }; });
  $$("[data-draft]", el).forEach((b) => (b.onclick = () => { const d = drafts.find((x) => x.id === b.dataset.draft); if (ro) return; compose({ draft: d, to: d.to_addrs, cc: d.cc_addrs, subject: d.subject, text: d.text_body, in_reply_to: d.in_reply_to }); }));
}
async function openMail(id, viewOnly = false) {
  const [m] = await q(sb.from("in_mail").select("*").eq("id", id));
  if (!m) return;
  if (!m.read && !viewOnly) { await sb.from("in_mail").update({ read: true }).eq("id", id); mailBadge(); }
  const files = await Promise.all((m.attachments || []).map(async (a) => { const { data } = await sb.storage.from("in-mail").createSignedUrl(a.path, 3600); return { ...a, url: data?.signedUrl }; }));
  const md = openModal(`<div class="modal-head"><h2 style="font-size:19px">${esc(m.subject || "(no subject)")}</h2><button class="btn ghost" data-close>Close</button></div>
    ${viewOnly ? "" : `<div class="row" style="gap:6px;flex-wrap:wrap;margin:-4px 0 10px">${m.trashed_at ? `<button class="btn sm" data-mx="restore">Restore</button><button class="btn sm" data-mx="forever">Delete forever</button>` : `${m.folder === "inbox" && !m.archived ? `<button class="btn sm" data-mx="archive">Archive</button>` : ""}${m.archived ? `<button class="btn sm" data-mx="unarchive">Move to Inbox</button>` : ""}<button class="btn sm" data-mx="trash">Delete</button><button class="btn sm" data-mx="unread">Mark unread</button><button class="btn sm" data-mx="star">${m.starred ? "★ Unstar" : "☆ Star"}</button>`}</div>`}
    <div class="small" style="line-height:1.7"><b>From:</b> ${esc(m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr)}<br><b>To:</b> ${esc(addrs(m.to_addrs))}${(m.cc_addrs || []).length ? `<br><b>Cc:</b> ${esc(addrs(m.cc_addrs))}` : ""}<br><span class="muted">${new Date(m.created_at).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" })}</span></div>
    <div id="ml-body" style="margin:14px 0;white-space:pre-wrap;font-size:15px;line-height:1.6;max-height:50vh;overflow:auto">${esc(m.text_body || "")}</div>
    ${m.html_body ? `<button class="btn sm ghost" id="ml-html">Show original formatting</button>` : ""}
    ${files.length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">${files.map((f) => `<a class="btn sm" target="_blank" rel="noopener" href="${esc(f.url || "#")}">📎 ${esc(f.name)}</a>`).join("")}</div>` : ""}
    <div class="modal-foot">${viewOnly ? `<span class="small muted" style="margin-right:auto">View only: you're reading an intern's mailbox.</span>` : `${m.folder === "inbox" ? `<button class="btn primary" data-re="reply">Reply</button><button class="btn" data-re="all">Reply all</button>` : ""}<button class="btn" data-re="fwd">Forward</button>`}</div>`, { wide: true });
  md.querySelector("#ml-html") && (md.querySelector("#ml-html").onclick = () => { const f = document.createElement("iframe"); f.setAttribute("sandbox", ""); f.style.cssText = "width:100%;height:50vh;border:1px solid var(--line);border-radius:10px;background:#fff"; f.srcdoc = m.html_body; md.querySelector("#ml-body").replaceWith(f); md.querySelector("#ml-html").remove(); });
  if (viewOnly) return;
  $$("[data-mx]", md).forEach((b) => (b.onclick = async () => { const a = b.dataset.mx;
    if (a === "forever") { if (!(await confirmBox("Delete this email forever?", "This can't be undone.", "Delete forever", { danger: true }))) return; await q(sb.from("in_mail").delete().eq("id", id)); }
    else await q(sb.from("in_mail").update({ archive: { archived: true }, unarchive: { archived: false }, trash: { trashed_at: new Date().toISOString() }, restore: { trashed_at: null }, unread: { read: false }, star: { starred: !m.starred } }[a]).eq("id", id));
    closeModal(); toast({ archive: "Archived", unarchive: "Moved to Inbox", trash: "Moved to Trash", restore: "Restored", unread: "Marked as unread", star: m.starred ? "Unstarred" : "Starred", forever: "Deleted forever" }[a]); mailBadge(); vMail(); }));
  const me = `${S.me.person.mail_name}@${MAILDOM}`, quote = `\n\n\nOn ${new Date(m.created_at).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" })}, ${m.from_name || m.from_addr} wrote:\n` + (m.text_body || "").split("\n").map((l) => "> " + l).join("\n");
  const re = (s) => (/^re:/i.test(s) ? s : "Re: " + s);
  $$("[data-re]", md).forEach((b) => (b.onclick = () => { const k = b.dataset.re; closeModal();
    if (k === "reply") compose({ to: m.from_addr, subject: re(m.subject), text: quote, in_reply_to: m.message_id });
    if (k === "all") compose({ to: [m.from_addr, ...(m.to_addrs || []).map((x) => x.Address)].filter((x) => x && x.toLowerCase() !== me).join(", "), cc: (m.cc_addrs || []).map((x) => x.Address).filter((x) => x.toLowerCase() !== me).join(", "), subject: re(m.subject), text: quote, in_reply_to: m.message_id });
    if (k === "fwd") compose({ subject: /^fwd:/i.test(m.subject) ? m.subject : "Fwd: " + m.subject, text: `\n\n\n---------- Forwarded message ----------\nFrom: ${m.from_name || ""} <${m.from_addr}>\nSubject: ${m.subject}\n\n${m.text_body || ""}`, fwdFiles: m.attachments || [] }); }));
}
function compose(pre = {}) {
  const files = []; const p = S.me.person;
  const md = openModal(`<div class="modal-head"><h2>New email</h2><button class="btn ghost" data-close>Close</button></div><form id="cm"><p class="small muted" style="margin-top:-6px">From ${esc(p.mail_name)}@${MAILDOM}</p>
    <div class="field"><label for="cm-to">To</label><input id="cm-to" value="${esc(pre.to || "")}" placeholder="name@company.com, another@gmail.com" required></div>
    <div class="field"><label for="cm-cc">Cc</label><input id="cm-cc" value="${esc(pre.cc || "")}"></div>
    <div class="field"><label for="cm-s">Subject</label><input id="cm-s" value="${esc(pre.subject || "")}" maxlength="250"></div>
    <div class="field"><label for="cm-t">Message</label><textarea id="cm-t" rows="10" required>${esc(pre.text || "")}</textarea><span class="small muted">Your name and “Branditude Global” are added at the end.</span></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><label class="btn sm" for="cm-f">📎 Attach files</label><input id="cm-f" type="file" multiple hidden><span id="cm-fl" class="small"></span></div>
    ${(pre.fwdFiles || []).length ? `<p class="small muted">Attachments of the original email are not forwarded; download and attach them if needed.</p>` : ""}
    <p class="err" id="cm-err"></p><div class="modal-foot"><span class="small muted" id="cm-saved" style="margin-right:auto"></span><button type="button" class="btn" data-close>Close</button>${pre.draft ? `<button type="button" class="btn ghost" id="cm-discard">Discard draft</button>` : ""}<button class="btn primary" id="cm-go">Send</button></div></form>`, { wide: true });
  const g = (x) => md.querySelector(x);
  // drafts: saved as you type (every few seconds) and when the window closes; removed once sent
  let draftId = pre.draft?.id || null, sent = false, dt;
  const snap = () => ({ to_addrs: g("#cm-to").value, cc_addrs: g("#cm-cc").value, subject: g("#cm-s").value, text_body: g("#cm-t").value, in_reply_to: pre.in_reply_to || null });
  const saveDraft = async () => { if (sent) return; const v = snap(); if (!v.to_addrs.trim() && !v.subject.trim() && !v.text_body.trim().replace(/^>.*$/gm, "").trim()) return;
    try { if (draftId) await q(sb.from("in_mail_drafts").update({ ...v, updated_at: new Date().toISOString() }).eq("id", draftId));
      else { const [d] = await q(sb.from("in_mail_drafts").insert({ ...v, person_id: p.id }).select("id")); draftId = d.id; }
      const n = g("#cm-saved"); if (n) n.textContent = "Draft saved"; } catch {} };
  md.addEventListener("input", () => { clearTimeout(dt); dt = setTimeout(saveDraft, 2500); });
  const obs = new MutationObserver(() => { if (!document.body.contains(md)) { obs.disconnect(); clearTimeout(dt); saveDraft().then(() => { if (S.tab === "mail" && S.mailBox === "drafts") vMail(); }); } });
  obs.observe(document.body, { childList: true, subtree: true });
  g("#cm-discard") && (g("#cm-discard").onclick = async () => { sent = true; await sb.from("in_mail_drafts").delete().eq("id", draftId); closeModal(); toast("Draft discarded"); vMail(); });
  g("#cm-f").onchange = (e) => { for (const f of e.target.files) { if (files.length >= 10) break; files.push(f); } e.target.value = ""; g("#cm-fl").textContent = files.map((f) => f.name).join(", "); };
  g("#cm").onsubmit = async (e) => { e.preventDefault(); const btn = g("#cm-go"); btn.disabled = true; btn.textContent = "Sending…"; g("#cm-err").textContent = "";
    try { if (files.reduce((s, f) => s + f.size, 0) > 10e6) throw new Error("Attachments can be up to 10 MB in total");
      const att = [];
      for (const f of files) { const path = `${p.id}/out/${crypto.randomUUID()}-${f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80)}`;
        const { error } = await sb.storage.from("in-mail").upload(path, f, { contentType: f.type || "application/octet-stream" }); if (error) throw new Error("Upload failed: " + error.message);
        att.push({ path, name: f.name, type: f.type, size: f.size }); }
      await fnCall({ action: "send", to: g("#cm-to").value, cc: g("#cm-cc").value, subject: g("#cm-s").value, text: g("#cm-t").value, in_reply_to: pre.in_reply_to || "", attachments: att });
      sent = true; clearTimeout(dt); if (draftId) await sb.from("in_mail_drafts").delete().eq("id", draftId);
      closeModal(); toast("Email sent"); if (S.tab === "mail") { S.mailBox = "sent"; vMail(); }
    } catch (x) { g("#cm-err").textContent = x.message; btn.disabled = false; btn.textContent = "Send"; } };
}


/* ---------------------------------------------------------------- College report (download / print as PDF) */
async function vCollege(box) {
  const el = box || $("#in-view"); const p = S.me.person;
  let people = []; if (isMgr()) people = await q(sb.from("in_people").select("*").eq("role", "intern").order("name"));
  const sel = isMgr() ? people.find((x) => x.id === S.repFor) || people[0] : p;
  if (!sel) { el.innerHTML = `<div class="card empty">No interns yet.</div>`; return; }
  el.innerHTML = `<div class="card"><h2 style="margin-top:0">Internship report for college</h2><p class="muted">A signed-ready report of attendance, hours, tasks completed and daily work. Only reports approved by your mentor are included. Download it as a PDF and submit it to your college.</p>
    <div class="fields">${isMgr() ? `<div class="field"><label for="cr-p">Intern</label><select id="cr-p">${people.map((x) => `<option value="${x.id}" ${x.id === sel.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label for="cr-f">From</label><input id="cr-f" type="date" value="${sel.start_date || ""}"></div><div class="field"><label for="cr-t">To</label><input id="cr-t" type="date" value="${sel.end_date && sel.end_date < todayIST() ? sel.end_date : todayIST()}"></div></div>
    <label class="check"><input type="checkbox" id="cr-log" checked> Include the daily work log</label>
    <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" id="cr-go">${ico("receipt")} Download report (PDF)</button></div>
    <p class="small muted">In the print window choose “Save as PDF”.</p></div>`;
  $("#cr-p") && ($("#cr-p").onchange = (e) => { S.repFor = e.target.value; vCollege(box); });
  $("#cr-go").onclick = async (e) => { e.target.disabled = true; try { await collegeReport(sel, $("#cr-f").value, $("#cr-t").value, $("#cr-log").checked); } catch (x) { toast(x.message, "error"); } e.target.disabled = false; };
}
async function collegeReport(p, from, to, withLog) {
  if (!from || !to || to < from) throw new Error("Choose the dates");
  const [att, tasks, reps] = await Promise.all([
    q(sb.from("in_attendance").select("*").eq("person_id", p.id).gte("day", from).lte("day", to).order("day")),
    q(sb.from("in_tasks").select("*").eq("person_id", p.id).eq("status", "done").gte("reviewed_at", from).lte("reviewed_at", to + "T23:59:59+05:30").order("reviewed_at")),
    q(sb.from("in_reports").select("*").eq("person_id", p.id).eq("status", "approved").gte("day", from).lte("day", to).order("day"))]);
  const days = att.filter((a) => a.check_in).length, h = att.reduce((s, a) => s + hrs(a), 0) || reps.reduce((s, r) => s + (+r.hours || 0), 0);
  const work = Math.max(1, Math.round((new Date(to) - new Date(from)) / 864e5) + 1), from1 = S.pts?.on && S.pts.from, counts = (t) => !from1 || new Date(t.reviewed_at).toLocaleDateString("en-CA", { timeZone: IST }) >= from1,   // older points used another scale
    pts = !from1 || to >= from1 ? tasks.filter(counts).reduce((s, t) => s + (t.awarded || 0), 0) : 0, extra = tasks.filter((t) => counts(t) && t.worth > 1).length;
  const repBy = Object.fromEntries(reps.map((r) => [r.day, r]));
  const w = window.open("", "_blank"); if (!w) return toast("Allow pop-ups to download the report", "error");
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Internship report · ${esc(p.name)}</title><style>
    body{font:13px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#16203a;margin:0}@page{margin:14mm}h1{font-size:22px;margin:0}h2{font-size:15px;margin:22px 0 8px;border-bottom:2px solid #16203a;padding-bottom:4px}
    table{width:100%;border-collapse:collapse}td,th{border:1px solid #c9cfdd;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f1f3f8}.meta td{border:0;padding:3px 0}
    .kp{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.kp div{border:1px solid #c9cfdd;border-radius:8px;padding:8px}.kp b{display:block;font-size:20px}.sig{display:flex;justify-content:space-between;margin-top:60px}.sig span{border-top:1px solid #16203a;padding-top:4px;min-width:150px;text-align:center}
    .head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px double #16203a;padding-bottom:10px;margin-bottom:12px}tr{break-inside:avoid}</style></head><body>
    <div class="head"><div><h1>Internship Report</h1><div>Branditude Global · Nagpur · branditudeglobal.com</div></div><img src="https://scale.branditudeglobal.com/assets/img/branditude-mark.svg" alt="" width="46" height="46"></div>
    <table class="meta"><tr><td>Intern: <b>${esc(p.name)}</b></td><td>College: <b>${esc(p.college || "—")}</b></td></tr><tr><td>Team / role: <b>${esc(p.team || "Intern")}</b></td><td>Mentor: <b>${esc(p.mentor_name || "—")}</b></td></tr>
      <tr><td>Internship period: <b>${fmtDate(p.start_date)}${p.end_date ? " – " + fmtDate(p.end_date) : " – ongoing"}</b></td><td>This report: <b>${fmtDate(from)} – ${fmtDate(to)}</b></td></tr></table>
    <h2>Summary</h2><div class="kp"><div><b>${days}</b>${days === 1 ? "day" : "days"} present</div><div><b>${h.toFixed(1)}</b>hours worked</div><div><b>${tasks.length}</b>${tasks.length === 1 ? "task" : "tasks"} completed</div><div><b>${reps.length}</b>approved daily ${reps.length === 1 ? "report" : "reports"}</div></div>
    <p>${esc(p.name)} worked with Branditude Global ${p.team ? "in the " + esc(p.team) + " team " : ""}from ${fmtDate(from)} to ${fmtDate(to)} (${work} ${work === 1 ? "day" : "days"}), was present on ${days} ${days === 1 ? "day" : "days"} for ${h.toFixed(1)} hours, completed ${tasks.length} assigned task${tasks.length === 1 ? "" : "s"} reviewed by a mentor${pts ? ` (${pts} performance ${pts === 1 ? "point" : "points"}${from1 && from1 > from ? ` since ${fmtDate(from1)}` : ""}${extra ? `, with ${extra} extra ${extra === 1 ? "task" : "tasks"}` : ""})` : ""}, and submitted ${reps.length} daily work report${reps.length === 1 ? "" : "s"} approved by the mentor.</p>
    <h2>Tasks completed</h2>${tasks.length ? `<table><tr><th style="width:28px">#</th><th>Task</th><th style="width:90px">Approved</th>${from1 ? `<th style="width:50px">Points</th>` : ""}<th>Mentor feedback</th></tr>${tasks.map((t, i) => `<tr><td>${i + 1}</td><td><b>${esc(t.title)}</b>${t.details ? `<br><span style="color:#555">${esc(t.details.slice(0, 220))}</span>` : ""}</td><td>${fmtShort(t.reviewed_at)}</td>${from1 ? `<td>${counts(t) ? t.awarded : ""}</td>` : ""}<td>${esc(t.feedback || "")}</td></tr>`).join("")}</table>` : "<p>No approved tasks in this period.</p>"}
    <h2>Attendance</h2>${att.length ? `<table><tr><th>Date</th><th>In</th><th>Out</th><th>Hours</th><th>Mode</th></tr>${att.map((a) => `<tr><td>${new Date(a.day).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</td><td>${tIST(a.check_in)}</td><td>${tIST(a.check_out)}</td><td>${hrs(a) ? hrs(a).toFixed(1) : "—"}</td><td>${a.mode === "remote" ? "Remote" : "Office"}</td></tr>`).join("")}</table>` : "<p>No attendance in this period.</p>"}
    ${withLog ? `<h2>Daily work log (approved by mentor)</h2>${reps.length ? `<table><tr><th style="width:95px">Date</th><th>Work done</th><th style="width:45px">Hours</th></tr>${reps.map((r) => `<tr><td>${fmtShort(r.day)}</td><td style="white-space:pre-wrap">${esc(r.done)}</td><td>${r.hours != null ? +r.hours : ""}</td></tr>`).join("")}</table>` : "<p>No daily reports in this period.</p>"}` : ""}
    <div class="sig"><span>Intern</span><span>Mentor</span><span>For Branditude Global</span></div>
    <p style="font-size:11px;color:#777;margin-top:20px">Generated on ${fmtDate(todayIST())} from the Branditude intern portal (interns.branditudeglobal.com).</p>
    <script>window.onload=()=>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}


/* ---------------------------------------------------------------- Excel upload (mentors) */
const COLS = [["name", /^name/i], ["email", /^e-?mail/i], ["phone", /whats|phone|mobile/i], ["role", /^role/i], ["team", /^team|department/i], ["college", /college|university|institute/i],
  ["mentor_name", /mentor/i], ["start_date", /start|joining/i], ["end_date", /^end|till|last day/i], ["stipend", /stipend/i], ["mail_name", /portal e-?mail|mail name/i], ["password", /password/i]];
async function loadXLSX() { if (window.XLSX) return window.XLSX; await new Promise((ok, no) => { const sc = document.createElement("script"); sc.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"; sc.onload = ok; sc.onerror = () => no(new Error("Couldn't load the Excel reader. Check your internet.")); document.head.appendChild(sc); }); return window.XLSX; }
const iso = (v) => { if (v == null || v === "") return ""; if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const t = String(v).trim(); let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t); if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return t; };
async function importSheet(file) {
  let rows = [];
  try { const X = await loadXLSX(); const wb = X.read(await file.arrayBuffer(), { cellDates: true }); const ws = wb.Sheets[wb.SheetNames.find((n) => /intern/i.test(n)) || wb.SheetNames[0]];
    const raw = X.utils.sheet_to_json(ws, { defval: "", raw: true });
    rows = raw.map((r) => { const o = {}; for (const [h, v] of Object.entries(r)) { const c = COLS.find(([, re]) => re.test(String(h).replace(/\*/g, "").trim())); if (c && !(c[0] in o)) o[c[0]] = v; }
      o.start_date = iso(o.start_date); o.end_date = iso(o.end_date); for (const k of Object.keys(o)) if (typeof o[k] !== "string") o[k] = o[k] instanceof Date ? iso(o[k]) : String(o[k]); return o; })
      .filter((o) => (o.name || o.email) && !/^example/i.test(o.name || ""));
  } catch (x) { return toast(x.message || "Couldn't read that file", "error"); }
  if (!rows.length) return toast("No people found. Use the Excel template: one person per row, with Name and Email.", "error");
  const bad = (o) => (!o.name ? "Name missing" : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email || "") ? "Email not valid" : o.password && o.password.length < 8 ? "Password under 8 characters" : "");
  const m = openModal(`<div class="modal-head"><h2>Add ${rows.length} ${rows.length === 1 ? "person" : "people"} from Excel</h2><button class="btn ghost" data-close>Close</button></div>
    <p class="small muted" style="margin-top:-4px">People already on the list (same email) are updated. A login is created for each new email with a password; they must set their own password the first time they sign in.</p>
    <div class="table-wrap" style="max-height:50vh;overflow:auto"><table style="min-width:0"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Team</th><th>College</th><th>Login</th><th></th></tr></thead><tbody>
    ${rows.map((o) => `<tr><td>${esc(o.name)}</td><td class="small">${esc(o.email)}</td><td class="small">${/mentor/i.test(o.role) ? "Mentor" : "Intern"}</td><td class="small">${esc(o.team || "")}</td><td class="small">${esc(o.college || "")}</td>
      <td class="small">${o.password ? "Password set" : "Email link"}</td><td class="small" style="color:var(--bad)">${esc(bad(o))}</td></tr>`).join("")}</tbody></table></div>
    <p class="err" id="ix-err"></p><div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ix-go" ${rows.some(bad) ? "disabled" : ""}>${rows.some(bad) ? "Fix the rows in red first" : `Add ${rows.length}`}</button></div>`, { wide: true });
  m.querySelector("#ix-go").onclick = async (e) => { e.target.disabled = true; e.target.textContent = "Adding…";
    try { const { data, error } = await sb.functions.invoke("in-admin", { body: { action: "import", rows } }); if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch {} throw new Error(msg); }
      S.people = await rpc("in_people_public").catch(() => S.people); vInterns();
      openModal(`<div class="modal-head"><h2>Done: ${data.added} added, ${data.updated} updated${data.failed ? `, ${data.failed} failed` : ""}</h2><button class="btn ghost" data-close>Close</button></div>
        <div class="table-wrap" style="max-height:55vh;overflow:auto"><table style="min-width:0"><thead><tr><th>Row</th><th>Name</th><th>Result</th><th>Login</th></tr></thead><tbody>
        ${data.results.map((r) => `<tr><td>${r.row}</td><td>${esc(r.name || r.email || "")}</td><td class="small" style="${r.ok ? "" : "color:var(--bad)"}">${r.ok ? (r.action === "added" ? "Added" : "Updated") : esc(r.error)}</td><td class="small">${esc(r.login || "")}</td></tr>`).join("")}</tbody></table></div>
        <p class="small muted">Share the portal link with them: https://interns.branditudeglobal.com</p>`, { wide: true });
    } catch (x) { m.querySelector("#ix-err").textContent = x.message; e.target.disabled = false; e.target.textContent = `Add ${rows.length}`; } };
}


/* ---------------------------------------------------------------- Attendance register (admin) */
async function vAtt(el) {
  const [y, mo] = S.month.split("-").map(Number), first = `${S.month}-01`, nd = new Date(y, mo, 0).getDate(), last = `${S.month}-${String(nd).padStart(2, "0")}`;
  const [people, att, rules] = await Promise.all([q(sb.from("in_people").select("id,name,team,start_date,end_date,group_id").eq("status", "active").order("name")), q(sb.from("in_attendance").select("*").gte("day", first).lte("day", last)), rpc("in_rules")]);
  const by = {}; att.forEach((a) => (by[a.person_id + a.day] = a)); const today = todayIST();
  const todayIn = att.filter((a) => a.day === today && a.check_in);
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="at-m" value="${S.month}" style="width:auto" aria-label="Month">
      <span class="small"><b>Today:</b> ${todayIn.length} of ${people.length} checked in${todayIn.length ? " · " + todayIn.map((a) => `${esc(nameOf(a.person_id).split(" ")[0])} ${tIST(a.check_in)}${a.late ? " (late)" : ""}${a.mode === "remote" ? " (remote)" : ""}`).join(", ") : ""}</span></div>
    <div class="table-wrap"><table class="in-reg"><thead><tr><th>Name</th>${Array.from({ length: nd }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>Days</th><th>Late</th><th>Hours</th></tr></thead><tbody>
    ${people.map((p) => { let d = 0, h = 0, l = 0; const cells = Array.from({ length: nd }, (_, i) => { const day = `${S.month}-${String(i + 1).padStart(2, "0")}`, a = by[p.id + day];
        if (a?.check_in) { d++; h += hrs(a); if (a.late) l++; } const absent = !a?.check_in && day < today && day >= (p.start_date || "") && (!p.end_date || day <= p.end_date) && rules.workdays.includes(new Date(day + "T12:00").getDay());
        return `<td class="${a?.check_in ? (a.late ? "l" : a.mode === "remote" ? "r" : "p") : absent ? "a" : ""}" title="${a?.check_in ? `${tIST(a.check_in)} – ${tIST(a.check_out)}${a.late ? ` · late ${a.late_min} min` : ""}` : ""}">${a?.check_in ? (a.late ? "L" : a.mode === "remote" ? "R" : "P") : absent ? "–" : ""}</td>`; }).join("");
      return `<tr><td><b>${esc(p.name)}</b></td>${cells}<td class="num">${d}</td><td class="num">${l}</td><td class="num">${h.toFixed(1)}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="small muted">P = on time at the office, R = remote, L = late (after ${rules.shift_start} + ${rules.grace} min), – = absent. Hover a day for times.${rules.linked ? " Also in the Growth Plan attendance module." : ""}</p>`;
  $("#at-m").onchange = (e) => { S.month = e.target.value; vAtt(el); };
}

(async () => { const { data } = await sb.auth.getSession(); S.uid = data?.session?.user?.id || null;
  sb.auth.onAuthStateChange((ev, s) => { S.uid = s?.user?.id || null; if (ev === "SIGNED_IN" && !S.me) boot(); });
  boot(); })();
