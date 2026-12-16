// Branditude intern work portal: interns.branditudeglobal.com (also scale.branditudeglobal.com/interns).
// Interns: sign in, check in/out, tasks (voice + photos), daily report, leaderboard, internship report for college.
// Mentors / Branditude team: team list, send & review tasks, attendance register, reports feed.
import { sb, q, friendly } from "./sb.js";
import { $, $$, esc, toast, openModal, closeModal, confirmBox, formModal, fmtDate, fmtShort, ico } from "./ui.js";

const IST = "Asia/Kolkata";
const tIST = (t) => (t ? new Date(t).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }) : "—");
const todayIST = () => new Date().toLocaleDateString("en-CA", { timeZone: IST });
const hrs = (a) => (a?.check_in && a?.check_out ? (new Date(a.check_out) - new Date(a.check_in)) / 36e5 : 0);
const rpc = (fn, a) => q(sb.rpc(fn, a));
const main = $("#in-main");
const S = { me: null, tab: "today", people: [], tasksView: "mine", files: [], month: todayIST().slice(0, 7) };
const PRI = { high: ["High", "bad"], normal: ["Normal", "info"], low: ["Low", ""] };
const STATUS = { todo: "To do", doing: "Doing", review: "Submitted", done: "Done" };
const RSTAT = { pending: ["Waiting for approval", "warn"], approved: ["Approved ✓", "good"], returned: ["Sent back", "bad"] };
const isMgr = () => !!S.me?.manager;
const myId = () => S.me?.person?.id || null;
const nameOf = (id) => S.people.find((p) => p.id === id)?.name || "—";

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
    return ($("#so").onclick = () => sb.auth.signOut().then(() => signIn()));
  }
  S.people = await rpc("in_people_public").catch(() => []);
  const want = (location.hash || "").slice(1); if (want) S.tab = want;
  draw();
  if (S.me.person?.must_change_pw) forcePw();
}
const TABS = () => [["today", "Today", "clock"], ["mail", "Mail", "inbox"], ["tasks", "Tasks", "check"], ["reports", "Daily reports", "book"], ["board", "Leaderboard", "star"], ["college", "College report", "receipt"],
  ...(isMgr() ? [["team", "Team", "users"], ["att", "Attendance", "grid"]] : [])];
function draw() {
  const p = S.me.person;
  if (!TABS().some((t) => t[0] === S.tab)) S.tab = "today";
  main.innerHTML = `<header class="in-top"><div class="row" style="gap:10px"><div class="brand-mark"><img src="https://scale.branditudeglobal.com/assets/img/branditude-mark.svg" alt="" width="24" height="24"></div>
      <div><b>Branditude Interns</b><div class="small muted">${esc(p ? `${p.name}${p.team ? " · " + p.team : ""}` : "Branditude team")}${isMgr() ? ` <span class="pill info">Mentor</span>` : ""}</div></div></div>
      <div class="row" style="gap:4px"><button class="btn ghost sm" id="in-pw"><span class="long">Change </span>Password</button><button class="btn ghost sm" id="in-out">Sign out</button></div></header>
    <nav class="in-tabs" aria-label="Sections">${TABS().map(([k, l, i]) => `<a href="#${k}" class="${S.tab === k ? "on" : ""}" ${S.tab === k ? 'aria-current="page"' : ""}>${ico(i)}<span>${l}</span></a>`).join("")}</nav>
    <main class="in-body route-in" id="in-view"><div class="loading"><span class="spinner"></span></div></main>`;
  $("#in-out").onclick = () => sb.auth.signOut().then(() => { S.me = null; signIn(); });
  $("#in-pw").onclick = () => formModal({ title: "Change password", submitLabel: "Save password",
    fields: [{ key: "pw", label: "New password (8+ characters)", type: "password", required: true }, { key: "pw2", label: "Type it again", type: "password", required: true }],
    onSave: async (v) => { if ((v.pw || "").length < 8) throw new Error("Use at least 8 characters"); if (v.pw !== v.pw2) throw new Error("The two passwords don't match");
      const { error } = await sb.auth.updateUser({ password: v.pw }); if (error) throw new Error(friendly(error)); toast("Password changed"); } });
  repBadge().catch(() => {}); mailBadge().catch(() => {});
  ({ today: vToday, mail: vMail, tasks: vTasks, reports: vReports, board: vBoard, college: vCollege, team: vTeam, att: vAtt })[S.tab]().catch((e) => ($("#in-view").innerHTML = `<div class="card empty">${esc(e.message)}</div>`));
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

addEventListener("hashchange", () => { const t = location.hash.slice(1); if (S.me && t && t !== S.tab) { S.tab = t; draw(); } });

/* ---------------------------------------------------------------- Today: check in/out + my open tasks + daily report */
async function vToday() {
  const el = $("#in-view"), p = S.me.person;
  if (!p) { el.innerHTML = `<div class="card"><h2 style="margin-top:0">Hi! You're signed in as a Branditude team login.</h2><p class="muted">Use Tasks, Team, Attendance and Daily reports to manage interns. Add yourself in Team as a mentor if you also want tasks sent to you.</p></div>`; return; }
  const me = await rpc("in_me"); S.me = me;
  const a = me.today, r = me.report || {};
  const tasks = await q(sb.from("in_tasks").select("*").eq("person_id", p.id).neq("status", "done").order("due_date", { ascending: true, nullsFirst: false }).limit(20));
  const state = !a ? "in" : !a.check_out ? "out" : "done";
  el.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px">
    <div class="card in-check ${state}"><div class="small muted">${new Date().toLocaleDateString("en-IN", { timeZone: IST, weekday: "long", day: "numeric", month: "long" })}</div>
      <h2 style="margin:6px 0">${state === "in" ? `Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${esc(p.name.split(" ")[0])}` : state === "out" ? `Checked in at ${tIST(a.check_in)}` : `Done for today · ${hrs(a).toFixed(1)} h`}</h2>
      ${state === "done" ? `<p class="muted">In ${tIST(a.check_in)} · Out ${tIST(a.check_out)}</p>` : `
      ${state === "in" ? `<div class="seg" role="group" aria-label="Where are you working"><button type="button" data-mode="office" aria-pressed="true">Office</button><button type="button" data-mode="remote" aria-pressed="false">Remote</button></div>` : `<p class="muted" style="margin:0 0 8px">${a.mode === "remote" ? "Working remotely" : "At the office"} · ${hrs({ check_in: a.check_in, check_out: new Date().toISOString() }).toFixed(1)} h so far</p>`}
      <button class="btn primary in-big" id="chk">${state === "in" ? "Check in" : "Check out"}</button>`}</div>
    <div class="card"><h3 style="margin-top:0">Daily report ${r.id ? `<span class="pill ${RSTAT[r.status || "pending"][1]}">${RSTAT[r.status || "pending"][0]}</span>` : ""}</h3>
      <form id="rep"><div class="field"><label for="rp-d">What did you do today?</label><textarea id="rp-d" rows="4" required placeholder="Made 3 posts for Dripin, edited the reel…">${esc(r.done || "")}</textarea></div>
        <div class="field"><label for="rp-n">Plan for tomorrow</label><textarea id="rp-n" rows="2">${esc(r.next || "")}</textarea></div>
        <div class="fields"><div class="field"><label for="rp-b">Anything stuck?</label><input id="rp-b" value="${esc(r.blockers || "")}"></div>
        <div class="field"><label for="rp-h">Hours worked</label><input id="rp-h" type="number" min="0" max="16" step="0.5" value="${r.hours ?? (a ? Math.round(hrs({ check_in: a.check_in, check_out: a.check_out || new Date().toISOString() }) * 2) / 2 : "")}"></div></div>
        <button class="btn">${r.id ? "Update report" : "Send report"}</button></form>
      ${r.comment ? `<p class="small" style="margin-top:8px;${r.status === "returned" ? "color:var(--bad)" : ""}"><b>Mentor:</b> ${esc(r.comment)}${r.status === "returned" ? `${/[.!?]$/.test(r.comment.trim()) ? "" : "."} Edit your report and send it again.` : ""}</p>` : ""}</div></div>
    <h3 style="margin:18px 0 8px">My open tasks</h3>${tasks.length ? taskCards(tasks, "mine") : `<div class="card empty">No open tasks. Nice!</div>`}`;
  let mode = "office";
  $$("[data-mode]", el).forEach((b) => (b.onclick = () => { mode = b.dataset.mode; $$("[data-mode]", el).forEach((x) => x.setAttribute("aria-pressed", x === b)); }));
  $("#chk") && ($("#chk").onclick = async (e) => { e.target.disabled = true; try { const r2 = await rpc("in_check", { p_mode: mode, p_note: "" }); toast(r2.check_out ? "Checked out. See you tomorrow!" : "Checked in. Have a great day!"); vToday(); } catch (x) { toast(x.message, "error"); e.target.disabled = false; } });
  $("#rep").onsubmit = async (e) => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true;
    try { await rpc("in_report_save", { p: { done: $("#rp-d").value, next: $("#rp-n").value, blockers: $("#rp-b").value, hours: $("#rp-h").value } }); toast("Report sent for approval"); vToday(); } catch (x) { toast(x.message, "error"); b.disabled = false; } };
}

/* ---------------------------------------------------------------- Tasks */
const urlCache = {};
async function signed(path) { if (urlCache[path]) return urlCache[path]; const { data } = await sb.storage.from("interns").createSignedUrl(path, 3600); return (urlCache[path] = data?.signedUrl || ""); }
function taskCards(list, view) {
  return `<div class="in-tasks">${list.map((t) => { const mine = t.person_id === myId(), sent = t.created_by === S.uid;
    const canReview = t.status === "review" && (isMgr() || sent);
    return `<article class="card in-task st-${t.status}"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start">
      <div><b>${esc(t.title)}</b><div class="small muted">${view !== "mine" ? `For ${esc(nameOf(t.person_id))} · ` : ""}${t.from_person ? `from ${esc(nameOf(t.from_person))}` : "from Branditude"}${t.due_date ? ` · due ${fmtShort(t.due_date)}` : ""}${t.points ? ` · ${t.points} pts` : ""}</div></div>
      <div class="row" style="gap:6px">${PRI[t.priority][1] ? `<span class="pill ${PRI[t.priority][1]}">${PRI[t.priority][0]}</span>` : ""}<span class="pill">${STATUS[t.status]}${t.status === "done" && t.awarded ? ` +${t.awarded}` : ""}</span></div></div>
      ${t.details ? `<p class="small" style="white-space:pre-wrap;margin:8px 0 0">${esc(t.details)}</p>` : ""}
      ${(t.files || []).length ? `<div class="in-files" data-files='${esc(JSON.stringify(t.files))}'></div>` : ""}
      ${t.link || t.note ? `<p class="small" style="margin:8px 0 0"><b>Work:</b> ${t.link ? `<a href="${esc(/^https?:\/\//.test(t.link) ? t.link : "https://" + t.link)}" target="_blank" rel="noopener">${esc(t.link.slice(0, 60))}</a> ` : ""}${esc(t.note || "")}</p>` : ""}
      ${t.feedback ? `<p class="small" style="margin:6px 0 0"><b>Feedback:</b> ${esc(t.feedback)}</p>` : ""}
      <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">
        ${mine && t.status === "todo" ? `<button class="btn sm" data-tk="doing" data-id="${t.id}">Start</button>` : ""}
        ${mine && (t.status === "doing" || t.status === "todo") ? `<button class="btn sm primary" data-tk="submit" data-id="${t.id}">Submit work</button>` : ""}
        ${mine && t.status === "review" ? `<span class="small muted">Waiting for review</span>` : ""}
        ${canReview ? `<button class="btn sm primary" data-tk="approve" data-id="${t.id}">Approve</button><button class="btn sm" data-tk="redo" data-id="${t.id}">Send back</button>` : ""}
        ${isMgr() && t.status !== "done" ? `<button class="btn sm ghost" data-tk="del" data-id="${t.id}">Delete</button>` : ""}</div></article>`; }).join("")}</div>`;
}
async function hydrateFiles(root) {
  for (const box of $$(".in-files", root)) { const files = JSON.parse(box.dataset.files || "[]");
    box.innerHTML = (await Promise.all(files.map(async (f) => { const u = await signed(f.path); if (!u) return "";
      return f.kind === "photo" ? `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Photo" loading="lazy"></a>` : `<audio controls preload="none" src="${esc(u)}"></audio>`; }))).join(""); }
}
async function vTasks() {
  const el = $("#in-view"), v = S.tasksView;
  let qy = sb.from("in_tasks").select("*").order("created_at", { ascending: false }).limit(300);
  if (v === "mine") qy = qy.eq("person_id", myId() || "00000000-0000-0000-0000-000000000000");
  if (v === "sent") qy = qy.eq("created_by", S.uid);
  if (v === "review") qy = qy.eq("status", "review");
  const list = await q(qy), open = list.filter((t) => t.status !== "done"), done = list.filter((t) => t.status === "done");
  el.innerHTML = `<div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px">
      <div class="seg" role="group" aria-label="Which tasks">${[["mine", "For me"], ["sent", "Sent by me"], ...(isMgr() ? [["review", "To review"], ["all", "Everyone"]] : [])].filter(([k]) => k !== "mine" || myId()).map(([k, l]) => `<button type="button" data-tv="${k}" aria-pressed="${v === k}">${l}</button>`).join("")}</div>
      <button class="btn primary" id="tk-new">${ico("plus")} New task</button></div>
    ${open.length ? taskCards(open, v) : `<div class="card empty">${v === "review" ? "Nothing waiting for review." : "No open tasks here."}</div>`}
    ${done.length ? `<details style="margin-top:14px"><summary class="small">${done.length} done</summary>${taskCards(done, v)}</details>` : ""}`;
  $$("[data-tv]", el).forEach((b) => (b.onclick = () => { S.tasksView = b.dataset.tv; vTasks(); }));
  $("#tk-new").onclick = () => newTask();
  hydrateFiles(el);
}

// new task: type or speak, add photos, record a voice note
function newTask(pre = {}) {
  S.files = [];
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const people = S.people.filter((p) => p.id !== undefined);
  const m = openModal(`<div class="modal-head"><h2>New task</h2><button class="btn ghost" data-close>Close</button></div>
    <form id="nt"><div class="field"><label>For</label><div class="chips" id="nt-for">${people.map((p) => `<button type="button" class="chip" data-p="${p.id}" aria-pressed="${pre.to === p.id}">${esc(p.name)}${p.id === myId() ? " (me)" : ""}</button>`).join("")}</div></div>
      <div class="field"><label for="nt-t">Task</label><div class="row" style="gap:8px"><input id="nt-t" required maxlength="160" placeholder="What needs to be done?" style="flex:1">
        ${SR ? `<button type="button" class="btn" id="nt-mic" aria-label="Speak the task">${ico("mic")} Speak</button>` : ""}</div>
        ${SR ? `<div class="row small" style="gap:6px;margin-top:4px"><span class="muted">Speaking in</span><select id="nt-lang" style="width:auto;padding:2px 6px"><option value="en-IN">English</option><option value="hi-IN">Hindi</option></select><span class="muted" id="nt-live"></span></div>` : ""}</div>
      <div class="field"><label for="nt-d">Details (optional)</label><textarea id="nt-d" rows="3"></textarea></div>
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <label class="btn" for="nt-ph">${ico("image")} Add photos</label><input id="nt-ph" type="file" accept="image/*" multiple hidden>
        <button type="button" class="btn" id="nt-rec">${ico("mic")} Record voice note</button></div>
      <div id="nt-att" class="in-att"></div>
      <div class="fields"><div class="field"><label for="nt-due">Due</label><input id="nt-due" type="date"></div>
        <div class="field"><label for="nt-pr">Priority</label><select id="nt-pr"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></div>
        ${isMgr() ? `<div class="field"><label for="nt-pts">Points</label><input id="nt-pts" type="number" min="0" max="1000" value="10"></div>` : ""}</div>
      <p class="err" id="nt-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="nt-go">Send task</button></div></form>`, { wide: true });
  const g = (s) => m.querySelector(s), err = (x) => (g("#nt-err").textContent = x);
  $$("#nt-for .chip", m).forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", c.getAttribute("aria-pressed") !== "true")));
  // speech → text
  if (SR && g("#nt-mic")) { let rec = null;
    g("#nt-mic").onclick = () => { if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = g("#nt-lang").value; rec.interimResults = true; rec.continuous = true; const base = g("#nt-t").value ? g("#nt-t").value + " " : "";
      rec.onresult = (ev) => { const txt = [...ev.results].map((r) => r[0].transcript).join(" ").trim(); const full = (base + txt).trim();
        if (full.length > 150) { g("#nt-t").value = full.slice(0, 150).replace(/\s\S*$/, ""); g("#nt-d").value = full; } else g("#nt-t").value = full; g("#nt-live").textContent = "Listening…"; };
      rec.onend = () => { rec = null; g("#nt-mic").innerHTML = `${ico("mic")} Speak`; g("#nt-live").textContent = ""; };
      rec.onerror = (ev) => err(ev.error === "not-allowed" ? "Allow the microphone to speak a task" : "Couldn't hear you, try again");
      rec.start(); g("#nt-mic").innerHTML = `■ Stop`; g("#nt-live").textContent = "Listening…"; };
  }
  // photos (shrunk before upload)
  g("#nt-ph").onchange = async (e) => { for (const f of [...e.target.files].slice(0, 10 - S.files.length)) { try { S.files.push({ kind: "photo", blob: await shrink(f), name: f.name }); } catch { err("Couldn't read " + f.name); } } e.target.value = ""; drawAtt(m); };
  // voice note
  let mr = null, chunks = [];
  g("#nt-rec").onclick = async () => {
    if (mr) { mr.stop(); return; }
    try { const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || "";
      mr = new MediaRecorder(stream, type ? { mimeType: type } : {}); chunks = []; const t0 = Date.now();
      mr.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
      mr.onstop = () => { stream.getTracks().forEach((t) => t.stop()); const base = (mr.mimeType || type || "audio/webm").split(";")[0];
        S.files.push({ kind: "voice", blob: new Blob(chunks, { type: base }), name: `Voice note ${Math.round((Date.now() - t0) / 1000)}s` }); mr = null; g("#nt-rec").innerHTML = `${ico("mic")} Record voice note`; drawAtt(m); };
      mr.start(); g("#nt-rec").innerHTML = `■ Stop recording`;
      setTimeout(() => mr && mr.state === "recording" && mr.stop(), 180000);
    } catch { err("Allow the microphone to record a voice note"); }
  };
  g("#nt").onsubmit = async (e) => { e.preventDefault(); err("");
    const to = $$("#nt-for .chip[aria-pressed=true]", m).map((c) => c.dataset.p); if (!to.length) return err("Choose who the task is for");
    const btn = g("#nt-go"); btn.disabled = true; btn.textContent = "Sending…";
    try { const files = [];
      for (const f of S.files) { const ext = f.kind === "photo" ? "jpg" : (f.blob.type.split("/")[1] || "webm").replace("mpeg", "mp3");
        const path = `${S.uid}/${crypto.randomUUID()}.${ext}`;
        const { error } = await sb.storage.from("interns").upload(path, f.blob, { contentType: f.kind === "photo" ? "image/jpeg" : f.blob.type, upsert: false });
        if (error) throw new Error("Upload failed: " + error.message); files.push({ kind: f.kind, path, name: f.name }); }
      const n = await rpc("in_task_create", { p_people: to, p: { title: g("#nt-t").value, details: g("#nt-d").value, due_date: g("#nt-due").value, priority: g("#nt-pr").value, points: g("#nt-pts")?.value, files } });
      closeModal(); toast(`Task sent to ${n} ${n === 1 ? "person" : "people"}`); S.tab === "tasks" ? vTasks() : draw();
    } catch (x) { err(x.message); btn.disabled = false; btn.textContent = "Send task"; } };
}
function drawAtt(m) {
  const box = m.querySelector("#nt-att");
  box.innerHTML = S.files.map((f, i) => `<div class="in-att-i">${f.kind === "photo" ? `<img src="${URL.createObjectURL(f.blob)}" alt="">` : `<audio controls src="${URL.createObjectURL(f.blob)}"></audio>`}<button type="button" class="btn sm ghost" data-rm="${i}" aria-label="Remove">✕</button></div>`).join("");
  $$("[data-rm]", box).forEach((b) => (b.onclick = () => { S.files.splice(+b.dataset.rm, 1); drawAtt(m); }));
}
async function shrink(file, max = 1600) {
  const img = await createImageBitmap(file); const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-tk]"); if (!b) return; const id = b.dataset.id, a = b.dataset.tk;
  try {
    if (a === "doing") { await rpc("in_task_move", { p_task: id, p_status: "doing" }); toast("Started"); }
    if (a === "submit") return formModal({ title: "Submit your work", submitLabel: "Submit", fields: [{ key: "link", label: "Link to your work (Drive, Canva, Figma…)", placeholder: "https://" }, { key: "note", label: "Note", type: "textarea" }],
      onSave: async (v) => { await rpc("in_task_move", { p_task: id, p_status: "review", p_link: v.link || "", p_note: v.note || "" }); toast("Submitted for review"); redraw(); } });
    if (a === "approve") return formModal({ title: "Approve task", submitLabel: "Approve", values: { points: "" }, fields: [...(isMgr() ? [{ key: "points", label: "Points (leave empty for the task's points)", type: "number", min: 0 }] : []), { key: "feedback", label: "Feedback (optional)", type: "textarea" }],
      onSave: async (v) => { await rpc("in_task_review", { p_task: id, p_ok: true, p_feedback: v.feedback || "", p_points: v.points === "" || v.points == null ? null : +v.points }); toast("Approved"); redraw(); } });
    if (a === "redo") return formModal({ title: "Send back", submitLabel: "Send back", fields: [{ key: "feedback", label: "What should change?", type: "textarea", required: true }],
      onSave: async (v) => { await rpc("in_task_review", { p_task: id, p_ok: false, p_feedback: v.feedback }); toast("Sent back with feedback"); redraw(); } });
    if (a === "del") { if (!(await confirmBox("Delete this task?", "It's removed for everyone.", "Delete", { danger: true }))) return; await q(sb.from("in_tasks").delete().eq("id", id)); toast("Deleted"); }
    redraw();
  } catch (x) { toast(x.message, "error"); }
});
const redraw = () => (S.tab === "today" ? vToday() : S.tab === "tasks" ? vTasks() : draw());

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
async function vMail() {
  const el = $("#in-view"), p = S.me.person;
  if (!p?.mail_name) { el.innerHTML = `<div class="card empty">${p ? "You don't have a portal email address yet. Ask your mentor." : "Team logins don't have a portal mailbox. Add yourself in Team as a mentor to get one."}</div>`; return; }
  const box = S.mailBox || "inbox";
  const [list, st] = await Promise.all([q(sb.from("in_mail").select("id,folder,from_addr,from_name,to_addrs,subject,text_body,read,created_at,attachments").eq("folder", box).order("created_at", { ascending: false }).limit(200)),
    S.mailStatus ? Promise.resolve(S.mailStatus) : fnCall({ action: "status" }).catch(() => ({ ready: false }))]);
  S.mailStatus = st;
  el.innerHTML = `<div class="card in-mailhead"><div><div class="small muted">Your email address</div><b style="font-size:17px">${esc(p.mail_name)}@${MAILDOM}</b></div>
      <button class="btn primary" id="ml-new" ${st.ready ? "" : "disabled"}>${ico("send")} New email</button></div>
    ${st.ready ? "" : `<div class="card" style="margin-top:10px;border-color:#f1c27d;background:#fff8ec"><b>Email is being switched on.</b> <span class="small">You can't send or receive yet. We'll tell you when it's ready.</span></div>`}
    ${st.ready && isMgr() ? `<p class="small muted" style="margin:8px 2px 0">Owner: if incoming mail isn't arriving, <button class="btn sm ghost" id="ml-setup">switch on incoming mail</button></p>` : ""}
    <div class="row" style="justify-content:space-between;margin:12px 0"><div class="seg" role="group" aria-label="Folder">${[["inbox", "Inbox"], ["sent", "Sent"]].map(([k, l]) => `<button type="button" data-mb="${k}" aria-pressed="${box === k}">${l}</button>`).join("")}</div>
      <button class="btn sm ghost" id="ml-ref">Refresh</button></div>
    ${list.length ? `<div class="card in-mlist">${list.map((m) => `<button class="in-mrow ${m.read ? "" : "unread"}" data-mail="${m.id}"><span class="in-mfrom">${esc(box === "sent" ? "To: " + addrs(m.to_addrs) : m.from_name || m.from_addr)}</span>
      <span class="in-msub"><b>${esc(m.subject || "(no subject)")}</b> <span class="muted">— ${esc((m.text_body || "").replace(/\s+/g, " ").slice(0, 90))}</span></span>
      <span class="in-mdate">${(m.attachments || []).length ? "📎 " : ""}${new Date(m.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span></button>`).join("")}</div>`
      : `<div class="card empty">${box === "inbox" ? `No emails yet. Share ${esc(p.mail_name)}@${MAILDOM} with clients and colleges.` : "You haven't sent any email yet."}</div>`}`;
  $$("[data-mb]", el).forEach((b) => (b.onclick = () => { S.mailBox = b.dataset.mb; vMail(); }));
  $("#ml-ref").onclick = () => { S.mailStatus = null; vMail(); mailBadge(); };
  $("#ml-new").onclick = () => compose();
  $("#ml-setup") && ($("#ml-setup").onclick = async (e) => { e.target.disabled = true; try { const r = await fnCall({ action: "setup" }); toast(r.already ? "Incoming mail was already on" : "Incoming mail switched on"); } catch (x) { toast(x.message, "error"); } e.target.disabled = false; });
  $$("[data-mail]", el).forEach((b) => (b.onclick = () => openMail(b.dataset.mail)));
}
async function openMail(id) {
  const [m] = await q(sb.from("in_mail").select("*").eq("id", id));
  if (!m) return;
  if (!m.read) { await sb.from("in_mail").update({ read: true }).eq("id", id); mailBadge(); }
  const files = await Promise.all((m.attachments || []).map(async (a) => { const { data } = await sb.storage.from("in-mail").createSignedUrl(a.path, 3600); return { ...a, url: data?.signedUrl }; }));
  const md = openModal(`<div class="modal-head"><h2 style="font-size:19px">${esc(m.subject || "(no subject)")}</h2><button class="btn ghost" data-close>Close</button></div>
    <div class="small" style="line-height:1.7"><b>From:</b> ${esc(m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr)}<br><b>To:</b> ${esc(addrs(m.to_addrs))}${(m.cc_addrs || []).length ? `<br><b>Cc:</b> ${esc(addrs(m.cc_addrs))}` : ""}<br><span class="muted">${new Date(m.created_at).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" })}</span></div>
    <div id="ml-body" style="margin:14px 0;white-space:pre-wrap;font-size:15px;line-height:1.6;max-height:50vh;overflow:auto">${esc(m.text_body || "")}</div>
    ${m.html_body ? `<button class="btn sm ghost" id="ml-html">Show original formatting</button>` : ""}
    ${files.length ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">${files.map((f) => `<a class="btn sm" target="_blank" rel="noopener" href="${esc(f.url || "#")}">📎 ${esc(f.name)}</a>`).join("")}</div>` : ""}
    <div class="modal-foot">${m.folder === "inbox" ? `<button class="btn primary" data-re="reply">Reply</button><button class="btn" data-re="all">Reply all</button>` : ""}<button class="btn" data-re="fwd">Forward</button><button class="btn ghost" data-re="del">Delete</button></div>`, { wide: true });
  md.querySelector("#ml-html") && (md.querySelector("#ml-html").onclick = () => { const f = document.createElement("iframe"); f.setAttribute("sandbox", ""); f.style.cssText = "width:100%;height:50vh;border:1px solid var(--line);border-radius:10px;background:#fff"; f.srcdoc = m.html_body; md.querySelector("#ml-body").replaceWith(f); md.querySelector("#ml-html").remove(); });
  const me = `${S.me.person.mail_name}@${MAILDOM}`, quote = `\n\n\nOn ${new Date(m.created_at).toLocaleString("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" })}, ${m.from_name || m.from_addr} wrote:\n` + (m.text_body || "").split("\n").map((l) => "> " + l).join("\n");
  const re = (s) => (/^re:/i.test(s) ? s : "Re: " + s);
  $$("[data-re]", md).forEach((b) => (b.onclick = async () => { const k = b.dataset.re;
    if (k === "del") { if (!(await confirmBox("Delete this email?", "It's removed from your mailbox.", "Delete", { danger: true }))) return; await q(sb.from("in_mail").delete().eq("id", id)); closeModal(); toast("Deleted"); return vMail(); }
    closeModal();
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
    <p class="err" id="cm-err"></p><div class="modal-foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="cm-go">Send</button></div></form>`, { wide: true });
  const g = (x) => md.querySelector(x);
  g("#cm-f").onchange = (e) => { for (const f of e.target.files) { if (files.length >= 10) break; files.push(f); } e.target.value = ""; g("#cm-fl").textContent = files.map((f) => f.name).join(", "); };
  g("#cm").onsubmit = async (e) => { e.preventDefault(); const btn = g("#cm-go"); btn.disabled = true; btn.textContent = "Sending…"; g("#cm-err").textContent = "";
    try { if (files.reduce((s, f) => s + f.size, 0) > 10e6) throw new Error("Attachments can be up to 10 MB in total");
      const att = [];
      for (const f of files) { const path = `${p.id}/out/${crypto.randomUUID()}-${f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80)}`;
        const { error } = await sb.storage.from("in-mail").upload(path, f, { contentType: f.type || "application/octet-stream" }); if (error) throw new Error("Upload failed: " + error.message);
        att.push({ path, name: f.name, type: f.type, size: f.size }); }
      await fnCall({ action: "send", to: g("#cm-to").value, cc: g("#cm-cc").value, subject: g("#cm-s").value, text: g("#cm-t").value, in_reply_to: pre.in_reply_to || "", attachments: att });
      closeModal(); toast("Email sent"); if (S.tab === "mail") { S.mailBox = "sent"; vMail(); }
    } catch (x) { g("#cm-err").textContent = x.message; btn.disabled = false; btn.textContent = "Send"; } };
}

/* ---------------------------------------------------------------- Leaderboard */
async function vBoard() {
  const el = $("#in-view"), rows = await rpc("in_leaderboard", { p_month: S.month + "-01" });
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="lb-m" value="${S.month}" style="width:auto" aria-label="Month"><span class="small muted">Approved task points + 2 per day present + 1 per daily report</span></div>
    ${rows.length ? `<div class="in-board">${rows.map((r, i) => `<div class="card in-rank ${r.person_id === myId() ? "me" : ""}"><span class="in-pos">${i < 3 ? ["🥇", "🥈", "🥉"][i] : i + 1}</span><div class="grow"><b>${esc(r.name)}</b><div class="small muted">${esc(r.team || "")} · ${r.tasks_done} tasks · ${r.days} days · ${r.reports} reports</div></div><b class="in-pts">${r.points}</b></div>`).join("")}</div>` : `<div class="card empty">No interns yet.</div>`}`;
  $("#lb-m").onchange = (e) => { S.month = e.target.value; vBoard(); };
}

/* ---------------------------------------------------------------- College report (download / print as PDF) */
async function vCollege() {
  const el = $("#in-view"); const p = S.me.person;
  let people = []; if (isMgr()) people = await q(sb.from("in_people").select("*").eq("role", "intern").order("name"));
  const sel = isMgr() ? people.find((x) => x.id === S.repFor) || people[0] : p;
  if (!sel) { el.innerHTML = `<div class="card empty">No interns yet.</div>`; return; }
  el.innerHTML = `<div class="card"><h2 style="margin-top:0">Internship report for college</h2><p class="muted">A signed-ready report of attendance, hours, tasks completed and daily work. Only reports approved by your mentor are included. Download it as a PDF and submit it to your college.</p>
    <div class="fields">${isMgr() ? `<div class="field"><label for="cr-p">Intern</label><select id="cr-p">${people.map((x) => `<option value="${x.id}" ${x.id === sel.id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></div>` : ""}
      <div class="field"><label for="cr-f">From</label><input id="cr-f" type="date" value="${sel.start_date || ""}"></div><div class="field"><label for="cr-t">To</label><input id="cr-t" type="date" value="${sel.end_date && sel.end_date < todayIST() ? sel.end_date : todayIST()}"></div></div>
    <label class="check"><input type="checkbox" id="cr-log" checked> Include the daily work log</label>
    <div class="row" style="gap:8px;margin-top:12px"><button class="btn primary" id="cr-go">${ico("receipt")} Download report (PDF)</button></div>
    <p class="small muted">In the print window choose “Save as PDF”.</p></div>`;
  $("#cr-p") && ($("#cr-p").onchange = (e) => { S.repFor = e.target.value; vCollege(); });
  $("#cr-go").onclick = async (e) => { e.target.disabled = true; try { await collegeReport(sel, $("#cr-f").value, $("#cr-t").value, $("#cr-log").checked); } catch (x) { toast(x.message, "error"); } e.target.disabled = false; };
}
async function collegeReport(p, from, to, withLog) {
  if (!from || !to || to < from) throw new Error("Choose the dates");
  const [att, tasks, reps] = await Promise.all([
    q(sb.from("in_attendance").select("*").eq("person_id", p.id).gte("day", from).lte("day", to).order("day")),
    q(sb.from("in_tasks").select("title,details,status,awarded,reviewed_at,link,feedback").eq("person_id", p.id).eq("status", "done").gte("reviewed_at", from).lte("reviewed_at", to + "T23:59:59+05:30").order("reviewed_at")),
    q(sb.from("in_reports").select("*").eq("person_id", p.id).eq("status", "approved").gte("day", from).lte("day", to).order("day"))]);
  const days = att.filter((a) => a.check_in).length, h = att.reduce((s, a) => s + hrs(a), 0) || reps.reduce((s, r) => s + (+r.hours || 0), 0);
  const work = Math.max(1, Math.round((new Date(to) - new Date(from)) / 864e5) + 1), pts = tasks.reduce((s, t) => s + (t.awarded || 0), 0);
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
    <p>${esc(p.name)} worked with Branditude Global ${p.team ? "in the " + esc(p.team) + " team " : ""}from ${fmtDate(from)} to ${fmtDate(to)} (${work} ${work === 1 ? "day" : "days"}), was present on ${days} ${days === 1 ? "day" : "days"} for ${h.toFixed(1)} hours, completed ${tasks.length} assigned task${tasks.length === 1 ? "" : "s"} reviewed by a mentor${pts ? ` (${pts} points)` : ""}, and submitted ${reps.length} daily work report${reps.length === 1 ? "" : "s"} approved by the mentor.</p>
    <h2>Tasks completed</h2>${tasks.length ? `<table><tr><th style="width:28px">#</th><th>Task</th><th style="width:90px">Approved</th><th>Mentor feedback</th></tr>${tasks.map((t, i) => `<tr><td>${i + 1}</td><td><b>${esc(t.title)}</b>${t.details ? `<br><span style="color:#555">${esc(t.details.slice(0, 220))}</span>` : ""}</td><td>${fmtShort(t.reviewed_at)}</td><td>${esc(t.feedback || "")}</td></tr>`).join("")}</table>` : "<p>No approved tasks in this period.</p>"}
    <h2>Attendance</h2>${att.length ? `<table><tr><th>Date</th><th>In</th><th>Out</th><th>Hours</th><th>Mode</th></tr>${att.map((a) => `<tr><td>${new Date(a.day).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</td><td>${tIST(a.check_in)}</td><td>${tIST(a.check_out)}</td><td>${hrs(a) ? hrs(a).toFixed(1) : "—"}</td><td>${a.mode === "remote" ? "Remote" : "Office"}</td></tr>`).join("")}</table>` : "<p>No attendance in this period.</p>"}
    ${withLog ? `<h2>Daily work log (approved by mentor)</h2>${reps.length ? `<table><tr><th style="width:95px">Date</th><th>Work done</th><th style="width:45px">Hours</th></tr>${reps.map((r) => `<tr><td>${fmtShort(r.day)}</td><td style="white-space:pre-wrap">${esc(r.done)}</td><td>${r.hours != null ? +r.hours : ""}</td></tr>`).join("")}</table>` : "<p>No daily reports in this period.</p>"}` : ""}
    <div class="sig"><span>Intern</span><span>Mentor</span><span>For Branditude Global</span></div>
    <p style="font-size:11px;color:#777;margin-top:20px">Generated on ${fmtDate(todayIST())} from the Branditude intern portal (interns.branditudeglobal.com).</p>
    <script>window.onload=()=>setTimeout(()=>print(),400)<\/script></body></html>`);
  w.document.close();
}

/* ---------------------------------------------------------------- Team (mentors) */
async function vTeam() {
  const el = $("#in-view"), list = await q(sb.from("in_people").select("*").order("status").order("name"));
  S.team = list;
  el.innerHTML = `<div class="row" style="justify-content:space-between;margin-bottom:12px"><span class="muted">${list.filter((p) => p.status === "active" && p.role === "intern").length} active interns · ${list.filter((p) => p.role === "mentor").length} mentors</span><div class="row" style="gap:8px;flex-wrap:wrap"><a class="btn" href="https://scale.branditudeglobal.com/assets/files/branditude-interns-template.xlsx" download>Excel template</a><label class="btn" for="tm-xl">Upload Excel</label><input id="tm-xl" type="file" accept=".xlsx,.xls,.csv" hidden><button class="btn primary" id="tm-add">${ico("plus")} Add intern or mentor</button></div></div>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Team</th><th>College</th><th>Period</th><th>Stipend</th><th>Login</th><th></th></tr></thead><tbody>
      ${list.map((p) => `<tr style="${p.status === "active" ? "" : "opacity:.55"}"><td><b>${esc(p.name)}</b>${p.role === "mentor" ? ` <span class="pill info">Mentor</span>` : ""}<br><span class="small muted">${esc(p.email)}</span>${p.mail_name ? `<br><span class="small">✉ ${esc(p.mail_name)}@team.branditudeglobal.com</span>` : ""}</td><td>${esc(p.team)}</td><td class="small">${esc(p.college)}</td>
        <td class="small">${fmtShort(p.start_date)} – ${p.end_date ? fmtShort(p.end_date) : "…"}</td><td class="num">${+p.stipend ? "₹" + (+p.stipend).toLocaleString("en-IN") : "—"}</td><td class="small">${p.user_id ? "✓ Signed in" : "Not yet"}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-tm="task" data-id="${p.id}">Send task</button> <button class="btn sm ghost" data-tm="edit" data-id="${p.id}">Edit</button></td></tr>`).join("")}</tbody></table></div>`
      : `<div class="card empty">Add your interns with their email. They sign in at interns.branditudeglobal.com with that email.</div>`}`;
  $("#tm-add").onclick = () => personForm();
  $("#tm-xl").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importSheet(f); };
  $$("[data-tm]", el).forEach((b) => (b.onclick = () => (b.dataset.tm === "edit" ? personForm(list.find((p) => p.id === b.dataset.id)) : newTask({ to: b.dataset.id }))));
}
function personForm(p) {
  formModal({ title: p ? p.name : "Add intern or mentor", submitLabel: "Save", values: p || { role: "intern", start_date: todayIST(), status: "active" },
    fields: [{ key: "name", label: "Name", required: true }, { key: "email", label: "Email (their login)", type: "email", required: true }, { key: "phone", label: "WhatsApp number" }, { key: "mail_name", label: "Portal email (before @team.branditudeglobal.com)", placeholder: "Leave empty to use their first name" },
      { key: "role", label: "Role", type: "select", options: [["intern", "Intern"], ["mentor", "Mentor (can assign and review)"]] }, { key: "team", label: "Team", placeholder: "Design, Video, Marketing, Tech…" },
      { key: "college", label: "College" }, { key: "mentor_name", label: "Mentor (printed on the college report)" }, { key: "start_date", label: "Start date", type: "date" }, { key: "end_date", label: "End date", type: "date" },
      { key: "stipend", label: "Stipend per month (₹)", type: "number", min: 0 }, { key: "status", label: "Status", type: "select", options: [["active", "Active"], ["completed", "Completed"], ["left", "Left"]] }],
    onSave: async (v) => { const row = { name: v.name.trim(), email: v.email.trim().toLowerCase(), phone: (v.phone || "").replace(/\D/g, ""), role: v.role, team: v.team || "", college: v.college || "", mentor_name: v.mentor_name || "", mail_name: (v.mail_name || "").trim().toLowerCase() || null,
        start_date: v.start_date || todayIST(), end_date: v.end_date || null, stipend: +v.stipend || 0, status: v.status || "active" };
      try { p ? await q(sb.from("in_people").update(row).eq("id", p.id)) : await q(sb.from("in_people").insert(row)); }
      catch (x) { throw new Error(/in_people_mail/i.test(x.message) ? "That portal email name is taken or not allowed (use letters, numbers, dots)" : /duplicate|unique|already/i.test(x.message) ? "This email is already on the list" : x.message); }
      toast(p ? "Saved" : `Added. ${row.name} can now sign in at interns.branditudeglobal.com with ${row.email}`); S.people = await rpc("in_people_public"); vTeam();
      if (!p && row.phone) setTimeout(() => { const msg = `Hi ${row.name.split(" ")[0]}, welcome to Branditude! 🎉\n\nYour intern portal: https://interns.branditudeglobal.com\nSign in with: ${row.email}\nTap “Email me a sign-in link” the first time, then set a password.\n\nCheck in every day, send your daily report, and your tasks will be there. All the best!`;
        openModal(`<div class="modal-head"><h2>Tell ${esc(row.name.split(" ")[0])}</h2><button class="btn ghost" data-close>Close</button></div><p class="small" style="white-space:pre-wrap">${esc(msg)}</p><div class="modal-foot"><a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/${row.phone.length === 10 ? "91" + row.phone : row.phone}?text=${encodeURIComponent(msg)}">Send on WhatsApp</a></div>`); }, 80); } });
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
      S.people = await rpc("in_people_public").catch(() => S.people); vTeam();
      openModal(`<div class="modal-head"><h2>Done: ${data.added} added, ${data.updated} updated${data.failed ? `, ${data.failed} failed` : ""}</h2><button class="btn ghost" data-close>Close</button></div>
        <div class="table-wrap" style="max-height:55vh;overflow:auto"><table style="min-width:0"><thead><tr><th>Row</th><th>Name</th><th>Result</th><th>Login</th></tr></thead><tbody>
        ${data.results.map((r) => `<tr><td>${r.row}</td><td>${esc(r.name || r.email || "")}</td><td class="small" style="${r.ok ? "" : "color:var(--bad)"}">${r.ok ? (r.action === "added" ? "Added" : "Updated") : esc(r.error)}</td><td class="small">${esc(r.login || "")}</td></tr>`).join("")}</tbody></table></div>
        <p class="small muted">Share the portal link with them: https://interns.branditudeglobal.com</p>`, { wide: true });
    } catch (x) { m.querySelector("#ix-err").textContent = x.message; e.target.disabled = false; e.target.textContent = `Add ${rows.length}`; } };
}

/* ---------------------------------------------------------------- Attendance register (mentors) */
async function vAtt() {
  const el = $("#in-view"), [y, mo] = S.month.split("-").map(Number), first = `${S.month}-01`, nd = new Date(y, mo, 0).getDate(), last = `${S.month}-${String(nd).padStart(2, "0")}`;
  const [people, att] = await Promise.all([q(sb.from("in_people").select("id,name,team,start_date,end_date").eq("status", "active").order("name")), q(sb.from("in_attendance").select("*").gte("day", first).lte("day", last))]);
  const by = {}; att.forEach((a) => (by[a.person_id + a.day] = a)); const today = todayIST();
  const todayIn = att.filter((a) => a.day === today && a.check_in);
  el.innerHTML = `<div class="row" style="gap:8px;margin-bottom:12px;justify-content:space-between;flex-wrap:wrap"><input type="month" id="at-m" value="${S.month}" style="width:auto" aria-label="Month">
      <span class="small"><b>Today:</b> ${todayIn.length} of ${people.length} checked in${todayIn.length ? " · " + todayIn.map((a) => `${esc(nameOf(a.person_id).split(" ")[0])} ${tIST(a.check_in)}${a.mode === "remote" ? " (remote)" : ""}`).join(", ") : ""}</span></div>
    <div class="table-wrap"><table class="in-reg"><thead><tr><th>Name</th>${Array.from({ length: nd }, (_, i) => `<th>${i + 1}</th>`).join("")}<th>Days</th><th>Hours</th></tr></thead><tbody>
    ${people.map((p) => { let d = 0, h = 0; const cells = Array.from({ length: nd }, (_, i) => { const day = `${S.month}-${String(i + 1).padStart(2, "0")}`, a = by[p.id + day];
        if (a?.check_in) { d++; h += hrs(a); } const absent = !a?.check_in && day < today && day >= (p.start_date || "") && (!p.end_date || day <= p.end_date) && new Date(day).getDay() !== 0;
        return `<td class="${a?.check_in ? (a.mode === "remote" ? "r" : "p") : absent ? "a" : ""}" title="${a?.check_in ? `${tIST(a.check_in)} – ${tIST(a.check_out)}` : ""}">${a?.check_in ? (a.mode === "remote" ? "R" : "P") : absent ? "–" : ""}</td>`; }).join("");
      return `<tr><td><b>${esc(p.name)}</b></td>${cells}<td class="num">${d}</td><td class="num">${h.toFixed(1)}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="small muted">P = office, R = remote, – = absent (Sundays and days before joining are left blank). Hover a day for check-in and check-out times.</p>`;
  $("#at-m").onchange = (e) => { S.month = e.target.value; vAtt(); };
}

(async () => { const { data } = await sb.auth.getSession(); S.uid = data?.session?.user?.id || null;
  sb.auth.onAuthStateChange((ev, s) => { S.uid = s?.user?.id || null; if (ev === "SIGNED_IN" && !S.me) boot(); });
  boot(); })();
