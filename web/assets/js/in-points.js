// Intern portal: points. A regular task = 1 point; extra tasks are worth what the admin sets and are taken up by choice.
// Points are earned on approval, rank the interns and can be exchanged for rewards. Database side: migration …116_intern_points.sql.
import { sb, q } from "./sb.js";
import { $, $$, esc, toast, confirmBox, formModal, fmtDate, fmtShort, ico } from "./ui.js";

const RS = { pending: ["Waiting for approval", "warn"], approved: ["Approved", "good"], declined: ["Declined", "bad"], cancelled: ["Cancelled", ""] };
const pts = (n) => `${n} ${n === 1 ? "point" : "points"}`;
const medal = (r) => (r.points > 0 && r.place <= 3 ? ["🥇", "🥈", "🥉"][r.place - 1] : r.place);
const href = (u) => (/^https?:\/\//i.test(u) ? u : "https://" + u);
const dayName = (d) => new Date(d + "T12:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

// S = the portal's state; the helpers come from interns.js
export function makePoints({ S, rpc, isMgr, myId, nameOf, grpLabel, view, empty, todayIST, addDays, go }) {
  const load = async () => (S.pts = await rpc("in_points_me").catch(() => null));
  const board = (month) => rpc("in_points_board", { p_month: month + "-01" });
  // what a task gives when approved; a finished task shows what it gave
  const worth = (t) => (t.status === "done" ? t.awarded : S.pts?.on ? t.worth ?? Math.min(t.points || 0, 1) : t.points) || 0;
  const label = (t) => { const n = worth(t); return !n ? "" : t.worth > 1 ? ` · <b style="color:#9a5b06">⭐ ${pts(n)}</b>` : ` · ${n} ${n === 1 ? "pt" : "pts"}`; };

  const offerCard = (o) => `<div class="in-mt" data-offer="${o.id}"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><div><b>${esc(o.title)}</b>
      <div class="small muted">${o.due_date ? `by ${fmtShort(o.due_date)}` : "no deadline"} · ${o.everyone ? "open to others too" : "offered to you"}${o.left != null ? ` · ${o.left} ${o.left === 1 ? "place" : "places"} left` : ""}${o.proof_needed ? ` · ${o.proof_needed} screenshot${o.proof_needed > 1 ? "s" : ""} needed` : ""}</div></div><span class="pill warn" style="white-space:nowrap">⭐ ${pts(o.worth)}</span></div>
    ${o.details ? `<p class="small" style="white-space:pre-wrap;margin:6px 0 0">${esc(o.details)}</p>` : ""}${o.ref_link ? `<p class="small" style="margin:6px 0 0">🔗 <a href="${esc(href(o.ref_link))}" target="_blank" rel="noopener">${esc(o.ref_link.slice(0, 70))}</a></p>` : ""}
    <div class="row" style="gap:6px;margin-top:8px"><button class="btn sm primary" data-take="${o.id}">I'll do it</button><button class="btn sm ghost" data-skip="${o.id}">Not for me</button></div></div>`;
  const ranking = (rows, mgr) => `<div class="in-board">${rows.map((r) => `<div class="card in-rank ${r.person_id === myId() ? "me" : ""}"><span class="in-pos">${medal(r)}</span><div class="grow"><b>${esc(r.name)}</b>${r.person_id === myId() ? " (you)" : ""}
      <div class="small muted">${r.tasks} ${r.tasks === 1 ? "task" : "tasks"} approved${r.extra ? ` · ${r.extra} extra` : ""} · ${r.total} in all${mgr ? ` · ${r.free} left to use` : ""}</div></div><b class="in-pts">${r.points}</b></div>`).join("")}</div>`;
  const redeemCard = (r, admin) => `<div class="in-mt" style="margin-top:8px"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start;flex-wrap:wrap"><div><b>${admin ? esc(nameOf(r.person_id)) + " · " : ""}${esc(r.title)}</b>
      <div class="small">${pts(r.cost)}${r.day ? ` · for ${dayName(r.day)}` : ""}</div>${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ""}${r.admin_note ? `<div class="small"><b>Admin:</b> ${esc(r.admin_note)}</div>` : ""}</div>
    <div class="row" style="gap:6px;align-items:center"><span class="pill ${RS[r.status][1]}">${RS[r.status][0]}</span>${r.status !== "pending" ? "" : admin ? `<button class="btn sm primary" data-rdy="${r.id}">✓ Approve</button><button class="btn sm ghost" data-rdn="${r.id}">✗ Decline</button>` : `<button class="btn sm ghost" data-rdx="${r.id}">Cancel</button>`}</div></div></div>`;
  const kpi = (l, n, cls = "") => `<div class="card in-kpi ${cls}" style="cursor:default"><span class="small muted">${l}</span><b>${n}</b></div>`;

  function badge() {
    const a = document.querySelector('.in-tabs a[href="#points"]'), n = isMgr() ? S.pts?.waiting : S.pts?.offers?.length; if (!a) return;
    a.querySelector(".in-badge")?.remove(); if (n) a.insertAdjacentHTML("beforeend", `<b class="in-badge">${n}</b>`);
  }
  // interns: a strip above every other tab while extra tasks are open to them
  function strip() {
    const box = $("#in-offers"), of = S.pts?.offers || []; if (!box) return;
    box.innerHTML = of.length && S.tab !== "points" ? `<button class="card in-alert warn" style="width:calc(100% - 24px);max-width:1072px;margin:12px auto 0;display:flex"><span class="in-ai">⭐</span><span class="grow">${of.length === 1 ? `Extra task: “${esc(of[0].title)}” for ${pts(of[0].worth)}` : `${of.length} extra tasks you can take, up to ${pts(Math.max(...of.map((o) => o.worth)))}`}</span><span class="muted">›</span></button>` : "";
    if (box.firstChild) box.firstChild.onclick = () => go("points");
  }
  // intern of the week: last week's best stays up all week, with this week's leader under it
  function weekCard() {
    const w = S.pts?.week, names = (x) => x.people.map((p) => esc(p.name) + (p.id === myId() ? " (you)" : "")).join(" & "), l = w?.last, n = w?.now; if (!w || !(l.people.length || n.people.length)) return "";
    const got = (x) => `${pts(x.people[0].points)}${x.people.length > 1 ? " each" : ""}`;
    return `<div class="card" style="margin-bottom:12px;border-color:#f1c27d;background:#fff8ec"><div class="row" style="gap:12px;align-items:center;flex-wrap:nowrap"><span style="font-size:34px;line-height:1">🏆</span><div class="grow">
      ${l.people.length ? `<div class="small muted">Intern of the week · ${fmtShort(l.from)} to ${fmtShort(l.to)}</div><b style="font-size:20px">${names(l)}</b><div class="small">${got(l)} that week</div>` : `<div class="small muted">Intern of the week</div><b>The first one is announced on Monday</b>`}
      ${n.people.length ? `<div class="small muted" style="margin-top:4px">Leading this week: <b>${names(n)}</b>, ${got(n)}</div>` : ""}</div></div></div>`;
  }
  const start = () => (S.pts.on ? "" : `<div class="card" style="margin-bottom:12px;border-color:#f1c27d;background:#fff8ec"><b>Points start on ${fmtDate(S.pts.from)}.</b> <span class="small">Work approved from that day counts.</span></div>`);
  const monthPick = () => `<input type="month" id="pt-m" value="${S.month}" style="width:auto" aria-label="Month">`;

  async function vPoints() {
    await load(); if (!S.pts) throw new Error("Couldn't load points. Refresh the page."); badge();
    return isMgr() ? vAdmin(view()) : vMine(view());
  }
  async function vMine(el) {
    const p = S.pts, [rows, rewards, mine] = await Promise.all([board(S.month), q(sb.from("in_rewards").select("*").eq("active", true).order("cost")), q(sb.from("in_redeems").select("*").eq("person_id", myId()).order("created_at", { ascending: false }).limit(50))]);
    const free = Math.max(0, p.free);
    el.innerHTML = `${start()}${weekCard()}<div class="in-kpis" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">${kpi("Points to use", free, "good")}${kpi("Earned this month", p.month, "info")}${kpi("Earned in all", p.total)}</div>
      <div class="in-dash"><div class="card"><h3 style="margin:0 0 4px">Extra tasks you can take</h3><p class="small muted" style="margin:0 0 8px">It's your choice. Once you say yes it goes to your tasks, and you get the points when the work is approved.</p>
          ${p.offers.length ? p.offers.map(offerCard).join("") : `<p class="small muted">Nothing open right now. New ones show up here.</p>`}</div>
        <div class="card"><h3 style="margin:0 0 4px">Use your points</h3><p class="small muted" style="margin:0 0 8px">Ask for a reward and Kunal sir approves it.</p>
          ${rewards.map((r) => `<div class="in-mt"><div class="row" style="justify-content:space-between;gap:8px"><div><b>${esc(r.title)}</b><div class="small muted">${esc(r.details)}</div></div><button class="btn sm ${free >= r.cost ? "primary" : ""}" data-ask="${r.id}" ${free >= r.cost ? "" : "disabled"}>Use ${r.cost}</button></div>
            <div class="in-bar" style="margin-top:8px"><span style="width:${Math.min(100, Math.round((free / r.cost) * 100))}%"></span></div><div class="small muted" style="margin-top:3px">${free >= r.cost ? "You have enough points" : `${r.cost - free} more to go`}</div></div>`).join("") || `<p class="small muted">Rewards will be added soon.</p>`}
          ${mine.length ? `<h4 style="margin:14px 0 0">Your requests</h4>${mine.map((r) => redeemCard(r)).join("")}` : ""}</div></div>
      <div class="row" style="justify-content:space-between;gap:8px;margin:18px 0 8px"><h3 style="margin:0">Ranking</h3>${monthPick()}</div>${rows.length ? ranking(rows) : empty("No interns yet.")}
      <div class="card" style="margin-top:14px"><h3 style="margin:0 0 6px">Points you earned</h3>${p.earned.length ? p.earned.map((t) => `<div class="in-rank-s"><div class="grow">${t.worth > 1 ? "⭐ " : ""}${esc(t.title)}<div class="small muted">Approved ${fmtShort(t.reviewed_at)}</div></div><b>+${t.awarded}</b></div>`).join("") : `<p class="small muted">Each approved task gives 1 point. Extra tasks give more.</p>`}</div>`;
    const answer = (sel, yes) => $$(sel, el).forEach((b) => (b.onclick = async () => { b.disabled = true;
      try { await rpc("in_extra_answer", { p_id: b.dataset.take || b.dataset.skip, p_yes: yes }); toast(yes ? "It's yours. You'll find it in Tasks." : "OK, removed from your list"); } catch (x) { toast(x.message, "error"); } vPoints(); }));
    answer("[data-take]", true); answer("[data-skip]", false);
    $$("[data-ask]", el).forEach((b) => (b.onclick = () => { const r = rewards.find((x) => x.id === b.dataset.ask);
      formModal({ title: `Use ${r.cost} points`, submitLabel: "Send request", values: { day: addDays(todayIST(), 1) }, fields: [...(r.days_off ? [{ key: "day", label: r.days_off > 1 ? "First day off" : "Which day off?", type: "date", required: true, min: addDays(todayIST(), 1) }] : []), { key: "note", label: "Note (optional)", full: true }],
        onSave: async (v) => { await rpc("in_redeem_ask", { p_reward: r.id, p_day: v.day || null, p_note: v.note || "" }); toast("Request sent. You'll see the answer here."); vPoints(); } }); }));
    $$("[data-rdx]", el).forEach((b) => (b.onclick = async () => { try { await rpc("in_redeem_cancel", { p_id: b.dataset.rdx }); toast("Cancelled"); } catch (x) { toast(x.message, "error"); } vPoints(); }));
    $("#pt-m").onchange = (e) => { S.month = e.target.value || S.month; vPoints(); };
  }

  async function vAdmin(el) {
    const [rows, extra, ans, rewards, asks] = await Promise.all([board(S.month), q(sb.from("in_extra").select("*").order("created_at", { ascending: false }).limit(100)), q(sb.from("in_extra_ans").select("*").order("at")),
      q(sb.from("in_rewards").select("*").order("cost")), q(sb.from("in_redeems").select("*").order("created_at", { ascending: false }).limit(200))]);
    const wait = asks.filter((r) => r.status === "pending"), old = asks.filter((r) => r.status !== "pending"), live = (x) => x.status === "open" && !(x.due_date && x.due_date < todayIST());
    const row = (x) => { const a = ans.filter((y) => y.extra_id === x.id), yes = a.filter((y) => y.accepted), full = x.slots && yes.length >= x.slots, who = x.everyone ? "Everyone" : x.people.map((i) => nameOf(i).split(" ")[0]).join(", ");
      return `<div class="in-mt" style="margin-top:8px"><div class="row" style="justify-content:space-between;gap:8px;align-items:flex-start"><div><b>${esc(x.title)}</b><div class="small muted">${esc(who)} · ${x.due_date ? `by ${fmtShort(x.due_date)}` : "no deadline"} · ${x.slots ? `${yes.length} of ${x.slots} taken` : `${yes.length} taken`}</div>
          ${yes.length ? `<div class="small">✓ ${yes.map((y) => esc(nameOf(y.person_id))).join(", ")}</div>` : ""}${a.length > yes.length ? `<div class="small muted">Not for them: ${a.filter((y) => !y.accepted).map((y) => esc(nameOf(y.person_id))).join(", ")}</div>` : ""}</div>
        <div class="row" style="gap:6px;align-items:center"><span class="pill warn" style="white-space:nowrap">⭐ ${x.worth}</span>${full && live(x) ? `<span class="pill good">Taken</span>` : x.due_date && x.due_date < todayIST() ? `<span class="pill">Over</span>` : `<button class="btn sm ghost" data-xo="${x.id}" data-to="${x.status === "open" ? "" : 1}">${x.status === "open" ? "Close" : "Open again"}</button>`}</div></div></div>`; };
    const open = extra.filter(live), closed = extra.filter((x) => !live(x));
    el.innerHTML = `${start()}${weekCard()}<p class="small muted" style="margin:0 0 12px">A regular task gives 1 point. To give more, offer an extra task here, or set the points on a task in Tasks. Points are added when you approve the work.</p>
      ${wait.length ? `<div class="card" style="margin-bottom:14px"><h3 style="margin:0">Rewards waiting for you <span class="pill warn">${wait.length}</span></h3>${wait.map((r) => redeemCard(r, true)).join("")}</div>` : ""}
      <div class="in-dash"><div class="card"><div class="row" style="justify-content:space-between;gap:8px"><h3 style="margin:0">Extra tasks</h3><button class="btn sm primary" id="pt-new">${ico("plus")} Offer extra task</button></div>
          ${open.length ? open.map(row).join("") : `<p class="small muted" style="margin-top:8px">None open. Offer one to everyone, a group or one intern; it becomes their task when they accept.</p>`}${closed.length ? `<details style="margin-top:10px"><summary class="small">${closed.length} closed</summary>${closed.map(row).join("")}</details>` : ""}</div>
        <div class="card"><div class="row" style="justify-content:space-between;gap:8px"><h3 style="margin:0">Rewards</h3><button class="btn sm" id="pt-rw">${ico("plus")} Add reward</button></div>
          ${rewards.map((r) => `<div class="in-rank-s" style="${r.active ? "" : "opacity:.55"}"><div class="grow"><b>${esc(r.title)}</b>${r.active ? "" : " (off)"}<div class="small muted">${pts(r.cost)}${r.days_off ? ` · ${r.days_off} paid ${r.days_off === 1 ? "day" : "days"} off` : ""}</div></div><button class="btn sm ghost" data-rw="${r.id}">Edit</button></div>`).join("") || `<p class="small muted" style="margin-top:8px">No rewards yet.</p>`}
          ${old.length ? `<details style="margin-top:10px"><summary class="small">${old.length} earlier ${old.length === 1 ? "request" : "requests"}</summary>${old.map((r) => redeemCard(r, true)).join("")}</details>` : ""}</div></div>
      <div class="row" style="justify-content:space-between;gap:8px;margin:18px 0 8px"><h3 style="margin:0">Ranking</h3>${monthPick()}</div>${rows.length ? ranking(rows, true) : empty("No interns yet.")}`;
    $("#pt-m").onchange = (e) => { S.month = e.target.value || S.month; vPoints(); };
    $("#pt-new").onclick = offerForm;
    $("#pt-rw").onclick = () => rewardForm();
    $$("[data-rw]", el).forEach((b) => (b.onclick = () => rewardForm(rewards.find((r) => r.id === b.dataset.rw))));
    $$("[data-xo]", el).forEach((b) => (b.onclick = async () => { try { await rpc("in_extra_open", { p_id: b.dataset.xo, p_open: !!b.dataset.to }); toast(b.dataset.to ? "Open again" : "Closed. Interns who took it keep it."); } catch (x) { toast(x.message, "error"); } vPoints(); }));
    $$("[data-rdy]", el).forEach((b) => (b.onclick = async () => { const r = asks.find((x) => x.id === b.dataset.rdy);
      if (!(await confirmBox(`Approve for ${nameOf(r.person_id)}?`, `${r.title}, ${pts(r.cost)}${r.day ? `. ${dayName(r.day)} is saved as paid leave` : ""}.`, "Approve"))) return;
      try { await rpc("in_redeem_decide", { p_id: r.id, p_ok: true, p_note: "" }); toast("Approved"); } catch (x) { toast(x.message, "error"); } vPoints(); }));
    $$("[data-rdn]", el).forEach((b) => (b.onclick = () => formModal({ title: "Decline request", submitLabel: "Decline", fields: [{ key: "note", label: "Reason (shown to the intern)", required: true, full: true }],
      onSave: async (v) => { await rpc("in_redeem_decide", { p_id: b.dataset.rdn, p_ok: false, p_note: v.note }); toast("Declined. The points are back with them."); vPoints(); } })));
  }
  function offerForm() {
    formModal({ title: "Offer an extra task", submitLabel: "Offer task", values: { who: "all", worth: 20, slots: 1, proof_needed: 0 },
      fields: [{ key: "title", label: "Task", required: true, full: true, placeholder: "Pitch at 6 pm in Hingna" }, { key: "details", label: "Details", type: "textarea", full: true },
        { key: "worth", label: "Points", type: "number", min: 1, required: true, help: "Early, late, far or important work: around 20 to 30" }, { key: "slots", label: "How many interns can take it", type: "number", min: 1, help: "Leave empty for no limit" },
        { key: "due_date", label: "Deadline", type: "date" }, { key: "proof_needed", label: "Screenshots needed to submit", type: "number", min: 0 }, { key: "ref_link", label: "Link (optional)", full: true },
        { key: "who", label: "Offer it to", type: "select", full: true, options: [["all", "Everyone"], ...S.groups.map((g) => [g.id, grpLabel(g.id)]), ["pick", "Only the interns picked below"]] },
        { key: "people", label: "Interns", type: "multiselect", full: true, options: S.people.filter((p) => p.role === "intern").map((p) => [p.id, p.name]) }],
      extraFoot: `<span class="small muted" style="margin-right:auto">They see it on the portal. No WhatsApp is sent.</span>`,
      onSave: async (v) => { const pick = v.who === "pick" || (v.who === "all" && v.people.length > 0);   // names picked = only them
        await rpc("in_extra_save", { p: { ...v, everyone: v.who === "all" && !pick, group_id: v.who === "all" || v.who === "pick" ? "" : v.who } }); toast("Offered on the portal"); vPoints(); } });
  }
  function rewardForm(r) {
    formModal({ title: r ? "Edit reward" : "Add reward", submitLabel: "Save", values: r || { active: true, days_off: 0 },
      fields: [{ key: "title", label: "Reward", required: true, full: true }, { key: "details", label: "Details", full: true }, { key: "cost", label: "Points needed", type: "number", min: 1, required: true },
        { key: "days_off", label: "Paid days off it gives", type: "number", min: 0, help: "0 if it isn't a day off" }, { key: "active", label: "Interns can ask for it", type: "checkbox", full: true }],
      onSave: async (v) => { const row = { title: v.title, details: v.details || "", cost: v.cost, days_off: v.days_off || 0, active: v.active };
        r ? await q(sb.from("in_rewards").update(row).eq("id", r.id)) : await q(sb.from("in_rewards").insert(row)); toast("Saved"); vPoints(); } });
  }
  // admin: change what a task is worth
  function setWorth(t, done) {
    formModal({ title: "Points for this task", submitLabel: "Save", values: { worth: t.worth ?? 1 }, fields: [{ key: "worth", label: t.title, type: "number", min: 0, required: true, full: true, help: "1 for a regular task" }],
      onSave: async (v) => { if (!(v.worth >= 0 && v.worth <= 1000)) throw new Error("Between 0 and 1000"); await q(sb.from("in_tasks").update({ worth: Math.round(v.worth) }).eq("id", t.id)); toast("Saved"); done(); } });
  }
  return { load, board, label, medal, badge, strip, weekCard, vPoints, setWorth };
}
